import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  DEFAULT_QUICK_REPLIES,
  MAX_CHATS,
  MAX_MSG_LEN,
  MAX_NAME_LEN,
  getPaths,
  loadQuickReplies,
} from '../src/config.mjs';
import {
  createEmptyState,
  findChatById,
  findChatByJid,
  loadState,
  saveState,
  upsertChat,
} from '../src/state.mjs';

const tempDirs = [];

function createTempEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phonebox-wpp-test-'));
  tempDirs.push(root);
  const home = path.join(root, 'home');
  const stateHome = path.join(root, 'state');
  const configHome = path.join(root, 'config');
  const runtimeDir = path.join(root, 'runtime');
  fs.mkdirSync(home, { recursive: true });
  return {
    root,
    env: {
      HOME: home,
      XDG_STATE_HOME: stateHome,
      XDG_CONFIG_HOME: configHome,
      XDG_RUNTIME_DIR: runtimeDir,
    },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('config paths and quick replies', () => {
  it('resolves XDG paths and falls back cleanly when XDG_RUNTIME_DIR is unset', () => {
    const { env } = createTempEnv();
    const paths = getPaths(env);

    assert.equal(paths.stateDir, path.join(env.XDG_STATE_HOME, 'phonebox-wpp'));
    assert.equal(paths.authDir, path.join(env.XDG_STATE_HOME, 'phonebox-wpp', 'auth'));
    assert.equal(paths.stateFile, path.join(env.XDG_STATE_HOME, 'phonebox-wpp', 'state.json'));
    assert.equal(paths.repliesFile, path.join(env.XDG_CONFIG_HOME, 'phonebox-wpp', 'replies.json'));
    assert.equal(paths.socketPath, path.join(env.XDG_RUNTIME_DIR, 'phonebox-wpp', 'bridge.sock'));

    const fallbackPaths = getPaths({ HOME: env.HOME });
    assert.equal(fallbackPaths.stateDir, path.join(env.HOME, '.local', 'state', 'phonebox-wpp'));
    assert.equal(fallbackPaths.configDir, path.join(env.HOME, '.config', 'phonebox-wpp'));
    assert.equal(fallbackPaths.socketPath, path.join(fallbackPaths.stateDir, 'bridge.sock'));
  });

  it('loads default quick replies when replies.json is missing or invalid', () => {
    const { env } = createTempEnv();
    const defaults = loadQuickReplies(env);
    assert.equal(defaults.length, 4);
    assert.deepEqual(defaults, DEFAULT_QUICK_REPLIES);

    const { configDir, repliesFile } = getPaths(env);
    fs.mkdirSync(configDir, { recursive: true });
    fs.writeFileSync(repliesFile, '{broken-json', 'utf8');
    assert.deepEqual(loadQuickReplies(env), DEFAULT_QUICK_REPLIES);

    fs.writeFileSync(repliesFile, JSON.stringify({ not: 'an array' }), 'utf8');
    assert.deepEqual(loadQuickReplies(env), DEFAULT_QUICK_REPLIES);
  });

  it('loads validated custom replies and ignores invalid entries', () => {
    const { env } = createTempEnv();
    const { configDir, repliesFile } = getPaths(env);
    fs.mkdirSync(configDir, { recursive: true });

    const custom = [
      { id: 1, label: 'Já volto', text: 'Já retorno em 5 min' },
      { id: 2, label: 'Ok!', text: 'Combinado' },
      { id: 3, text: 'Sem rótulo explícito' },
      { id: 4, label: 'Liga', text: 'Pode me ligar?' },
      { id: 90, label: 'Reserved AI', text: 'should be ignored' },
      { id: 2, label: 'Duplicate', text: 'should be ignored' },
      { id: 5, label: 'Empty', text: '   ' },
    ];
    fs.writeFileSync(repliesFile, JSON.stringify(custom), 'utf8');

    const loaded = loadQuickReplies(env);
    assert.deepEqual(loaded, [
      { id: 1, label: 'Já volto', text: 'Já retorno em 5 min' },
      { id: 2, label: 'Ok!', text: 'Combinado' },
      { id: 3, label: 'Sem rótulo explícito', text: 'Sem rótulo explícito' },
      { id: 4, label: 'Liga', text: 'Pode me ligar?' },
    ]);
  });
});

describe('state store', () => {
  it('writes atomically with 0700 dir, 0600 file, and no leftover .tmp files', () => {
    const { env } = createTempEnv();
    const state = createEmptyState();
    upsertChat(state, {
      jid: '5511999998888@s.whatsapp.net',
      phone: '5511999998888',
      name: 'Alice',
      lastMessage: 'Oi!',
      unread: true,
      updatedAt: 1_700_000_000_000,
    });

    const savedPath = saveState(state, env);
    const { stateDir, stateFile } = getPaths(env);
    assert.equal(savedPath, stateFile);

    const dirMode = fs.statSync(stateDir).mode & 0o777;
    const fileMode = fs.statSync(stateFile).mode & 0o777;
    assert.equal(dirMode, 0o700);
    assert.equal(fileMode, 0o600);

    const entries = fs.readdirSync(stateDir);
    assert.deepEqual(entries, ['state.json']);

    const reloaded = loadState(env);
    assert.deepEqual(reloaded, state);
  });

  it('cleans up temp file if atomic rename fails', () => {
    const { env } = createTempEnv();
    const { stateDir, stateFile } = getPaths(env);
    // Make stateFile a directory so renameSync(tmpFile, stateFile) fails with EISDIR
    fs.mkdirSync(stateFile, { recursive: true });

    assert.throws(() => saveState(createEmptyState(), env));

    const leftovers = fs.readdirSync(stateDir).filter((name) => name.endsWith('.tmp'));
    assert.deepEqual(leftovers, []);
  });

  it('enforces monotonic chatId allocation, 15-chat cap, and never reuses evicted IDs', () => {
    const state = createEmptyState();

    for (let i = 1; i <= 18; i++) {
      const entry = upsertChat(state, {
        jid: `55119000000${String(i).padStart(2, '0')}@s.whatsapp.net`,
        phone: `55119000000${String(i).padStart(2, '0')}`,
        name: `Contato ${i}`,
        lastMessage: `Mensagem ${i}`,
        unread: true,
        updatedAt: 1000 + i,
      });
      assert.equal(entry.chatId, i);
    }

    assert.equal(state.chats.length, MAX_CHATS);
    assert.equal(state.nextChatId, 19);
    // Oldest 3 (chatId 1, 2, 3) were evicted; most recent 15 remain
    assert.equal(findChatById(state, 1), null);
    assert.equal(findChatById(state, 4)?.chatId, 4);
    assert.equal(state.chats[0].chatId, 18);

    // Re-upsert evicted JID #1 -> gets new chatId 19, nextChatId becomes 20
    const reAdded = upsertChat(state, {
      jid: '5511900000001@s.whatsapp.net',
      phone: '5511900000001',
      name: 'Contato 1 voltou',
      lastMessage: 'Voltei!',
      unread: true,
      updatedAt: 2000,
    });

    assert.equal(reAdded.chatId, 19);
    assert.equal(state.chats.length, MAX_CHATS);
    assert.equal(state.nextChatId, 20);
    assert.equal(state.chats[0].chatId, 19);
    assert.equal(findChatByJid(state, '5511900000001@s.whatsapp.net')?.chatId, 19);
  });

  it('preserves chatId when updating existing JID, derives isGroup, and truncates long fields', () => {
    const state = createEmptyState();

    const personal = upsertChat(state, {
      jid: '12345@lid',
      name: 'A'.repeat(100),
      lastMessage: '😀'.repeat(200),
      unread: true,
      updatedAt: 100,
    });
    assert.equal(personal.chatId, 1);
    assert.equal(personal.isGroup, false);
    assert.equal(Array.from(personal.name).length, MAX_NAME_LEN);
    assert.equal(Array.from(personal.lastMessage).length, MAX_MSG_LEN);

    const group = upsertChat(state, {
      jid: '120363000000000@g.us',
      name: 'Equipe',
      lastMessage: 'João: bom dia',
      unread: true,
      updatedAt: 200,
    });
    assert.equal(group.chatId, 2);
    assert.equal(group.isGroup, true);
    assert.equal(state.chats[0].chatId, 2);

    // Update personal chat -> preserves chatId 1, moves to index 0, nextChatId unchanged
    const updated = upsertChat(state, {
      jid: '12345@lid',
      lastMessage: 'Respondido',
      unread: false,
      updatedAt: 300,
    });
    assert.equal(updated.chatId, 1);
    assert.equal(state.nextChatId, 3);
    assert.equal(state.chats[0].chatId, 1);
    assert.equal(updated.unread, false);
    assert.equal(updated.name, 'A'.repeat(MAX_NAME_LEN));
  });

  it('backs up corrupt state.json with 0600 permissions and returns empty state', () => {
    const { env } = createTempEnv();
    const { stateDir, stateFile } = getPaths(env);
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(stateFile, '{invalid', { mode: 0o600 });

    const recovered = loadState(env);
    assert.deepEqual(recovered, { version: 1, nextChatId: 1, chats: [] });

    const backups = fs.readdirSync(stateDir).filter((name) => name.startsWith('state.json.corrupt.'));
    assert.equal(backups.length, 1);
    const backupMode = fs.statSync(path.join(stateDir, backups[0])).mode & 0o777;
    assert.equal(backupMode, 0o600);
  });

  it('backs up state.json with invalid schema and returns empty state', () => {
    const { env } = createTempEnv();
    const { stateDir, stateFile } = getPaths(env);
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(stateFile, JSON.stringify({ version: 2, nextChatId: 0, chats: 'bad' }), {
      mode: 0o600,
    });

    const recovered = loadState(env);
    assert.deepEqual(recovered, { version: 1, nextChatId: 1, chats: [] });

    const backups = fs.readdirSync(stateDir).filter((name) => name.startsWith('state.json.corrupt.'));
    assert.equal(backups.length, 1);
    const backupMode = fs.statSync(path.join(stateDir, backups[0])).mode & 0o777;
    assert.equal(backupMode, 0o600);
  });

  it('rejects duplicate chatId, duplicate jid, >MAX_CHATS, and invalid ChatEntry field types', () => {
    const validChat = (id) => ({
      chatId: id,
      jid: `55119000000${String(id).padStart(2, '0')}@s.whatsapp.net`,
      phone: `55119000000${String(id).padStart(2, '0')}`,
      name: `Contato ${id}`,
      lastMessage: 'oi',
      isGroup: false,
      unread: false,
      updatedAt: 1000 + id,
    });

    const invalidStates = [
      // Duplicate chatId
      {
        version: 1,
        nextChatId: 3,
        chats: [validChat(1), { ...validChat(2), chatId: 1 }],
      },
      // Duplicate jid
      {
        version: 1,
        nextChatId: 3,
        chats: [validChat(1), { ...validChat(2), jid: validChat(1).jid }],
      },
      // Exceeds MAX_CHATS (16 entries)
      {
        version: 1,
        nextChatId: 20,
        chats: Array.from({ length: MAX_CHATS + 1 }, (_, i) => validChat(i + 1)),
      },
      // Invalid phone type
      { version: 1, nextChatId: 2, chats: [{ ...validChat(1), phone: 5511999998888 }] },
      // Missing/invalid name
      { version: 1, nextChatId: 2, chats: [{ ...validChat(1), name: null }] },
      // Missing/invalid lastMessage
      { version: 1, nextChatId: 2, chats: [{ ...validChat(1), lastMessage: 123 }] },
      // Invalid isGroup
      { version: 1, nextChatId: 2, chats: [{ ...validChat(1), isGroup: 'false' }] },
      // Invalid unread
      { version: 1, nextChatId: 2, chats: [{ ...validChat(1), unread: 1 }] },
      // Invalid updatedAt
      { version: 1, nextChatId: 2, chats: [{ ...validChat(1), updatedAt: '1000' }] },
    ];

    for (const badState of invalidStates) {
      const { env } = createTempEnv();
      const { stateDir, stateFile } = getPaths(env);
      fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(stateFile, JSON.stringify(badState), { mode: 0o600 });

      const recovered = loadState(env);
      assert.deepEqual(recovered, { version: 1, nextChatId: 1, chats: [] });

      const backups = fs.readdirSync(stateDir).filter((name) => name.startsWith('state.json.corrupt.'));
      assert.equal(backups.length, 1);
    }
  });

  it('preserves existing name and lastMessage when updating with null or empty name', () => {
    const state = createEmptyState();
    upsertChat(state, {
      jid: '5511999998888@s.whatsapp.net',
      phone: '5511999998888',
      name: 'Alice',
      lastMessage: 'Mensagem original',
      unread: true,
      updatedAt: 100,
    });

    const updatedWithNulls = upsertChat(state, {
      jid: '5511999998888@s.whatsapp.net',
      name: null,
      lastMessage: null,
      unread: false,
      updatedAt: 200,
    });
    assert.equal(updatedWithNulls.name, 'Alice');
    assert.equal(updatedWithNulls.lastMessage, 'Mensagem original');

    const updatedWithEmptyName = upsertChat(state, {
      jid: '5511999998888@s.whatsapp.net',
      name: '',
      lastMessage: 'Nova mensagem',
      updatedAt: 300,
    });
    assert.equal(updatedWithEmptyName.name, 'Alice');
    assert.equal(updatedWithEmptyName.lastMessage, 'Nova mensagem');
  });

  it('preserves existing phone on null/empty/non-string updates and normalizes NaN updatedAt', () => {
    const { env } = createTempEnv();
    const state = createEmptyState();

    // Create with non-string phone and NaN updatedAt -> normalized to null and finite timestamp
    const created = upsertChat(state, {
      jid: '99999@lid',
      phone: 5511999998888,
      name: 'Bob',
      lastMessage: 'Oi',
      unread: true,
      updatedAt: Number.NaN,
    });
    assert.equal(created.phone, null);
    assert.equal(Number.isFinite(created.updatedAt), true);

    // Resolve phone on subsequent message
    const withPhone = upsertChat(state, {
      jid: '99999@lid',
      phone: ' 5511999998888 ',
      lastMessage: 'Tudo bem?',
      updatedAt: 500,
    });
    assert.equal(withPhone.phone, '5511999998888');
    assert.equal(withPhone.updatedAt, 500);

    // Later @lid message without remoteJidAlt passes null/empty/non-string phone and NaN updatedAt
    for (const badPhone of [null, '', '   ', 12345]) {
      const updated = upsertChat(state, {
        jid: '99999@lid',
        phone: badPhone,
        lastMessage: 'Segue lá',
        updatedAt: Number.NaN,
      });
      assert.equal(updated.phone, '5511999998888');
      assert.equal(Number.isFinite(updated.updatedAt), true);
    }

    // Round-trip through saveState + loadState never triggers corrupt backup
    saveState(state, env);
    const reloaded = loadState(env);
    assert.deepEqual(reloaded, state);
  });
});
