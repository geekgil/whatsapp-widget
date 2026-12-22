import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  MAX_PUSH_BYTES,
  buildPushPayload,
  calculateBackoffMs,
  createBridge,
  extractMessageText,
  extractPhoneFromJid,
  isSupportedChatJid,
  serializePushPayload,
} from '../src/bridge.mjs';
import { DEFAULT_QUICK_REPLIES, MAX_CHATS, getPaths } from '../src/config.mjs';
import { loadState } from '../src/state.mjs';

const tempDirs = [];
const activeServers = [];

function createTempEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phonebox-wpp-bridge-test-'));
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

function createLogSpy() {
  const entries = [];
  const record = (level) => (obj) => {
    entries.push({ level, ...obj });
  };
  const logger = {
    info: record('info'),
    warn: record('warn'),
    error: record('error'),
    debug: record('debug'),
    trace: record('trace'),
    fatal: record('fatal'),
    child: () => logger,
  };
  return { logger, entries };
}

function createMockSocketFactory(overrides = {}) {
  const sockets = [];
  const socketConfigs = [];

  function makeWASocket(config) {
    socketConfigs.push(config);
    const ev = new EventEmitter();
    const sock = {
      ev,
      end: () => {},
      groupMetadata: overrides.groupMetadata ?? (async () => ({ subject: 'Grupo Teste' })),
      signalRepository: {
        lidMapping: {
          getPNForLID: overrides.getPNForLID ?? (async () => null),
        },
      },
    };
    sockets.push(sock);
    return sock;
  }

  return { makeWASocket, sockets, socketConfigs };
}

function createMockAuthState() {
  return async (authDir) => {
    const credsPath = path.join(authDir, 'creds.json');
    fs.writeFileSync(credsPath, JSON.stringify({ me: null }), { mode: 0o644 });
    return {
      state: { creds: {}, keys: {} },
      saveCreds: async () => {
        fs.writeFileSync(credsPath, JSON.stringify({ saved: true }), { mode: 0o644 });
      },
    };
  };
}

async function startMockPhoneBoxServer(handler) {
  const received = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let parsed = null;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        parsed = null;
      }
      received.push({
        method: req.method,
        url: req.url,
        rawBody,
        byteLength: Buffer.byteLength(rawBody, 'utf8'),
        body: parsed,
      });
      if (handler) {
        handler(req, res, parsed);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  activeServers.push(server);
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    received,
    server,
  };
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const server = activeServers.pop();
    await new Promise((resolve) => server.close(resolve));
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('bridge pure helpers', () => {
  it('filters supported JIDs and rejects broadcasts and newsletters', () => {
    assert.equal(isSupportedChatJid('5511999998888@s.whatsapp.net'), true);
    assert.equal(isSupportedChatJid('1234567890@lid'), true);
    assert.equal(isSupportedChatJid('120363000000000@g.us'), true);

    assert.equal(isSupportedChatJid('status@broadcast'), false);
    assert.equal(isSupportedChatJid('12345@broadcast'), false);
    assert.equal(isSupportedChatJid('120363000000@newsletter'), false);
    assert.equal(isSupportedChatJid(''), false);
    assert.equal(isSupportedChatJid(null), false);
  });

  it('extracts E.164 phone only from @s.whatsapp.net JIDs', () => {
    assert.equal(extractPhoneFromJid('5511999998888@s.whatsapp.net'), '5511999998888');
    assert.equal(extractPhoneFromJid('5511999998888:12@s.whatsapp.net'), '5511999998888');
    assert.equal(extractPhoneFromJid('1234567890@lid'), null);
    assert.equal(extractPhoneFromJid('120363000000000@g.us'), null);
    assert.equal(extractPhoneFromJid('000123@s.whatsapp.net'), null);
  });

  it('extracts text from standard, wrapped, and media messages and ignores protocol messages', () => {
    assert.equal(extractMessageText({ conversation: '  Oi \n tudo bem?  ' }), 'Oi tudo bem?');
    assert.equal(extractMessageText({ extendedTextMessage: { text: 'Link enviado' } }), 'Link enviado');
    assert.equal(
      extractMessageText({ ephemeralMessage: { message: { conversation: 'Temporária' } } }),
      'Temporária',
    );
    assert.equal(extractMessageText({ imageMessage: { caption: 'Foto do recibo' } }), 'Foto do recibo');
    assert.equal(extractMessageText({ imageMessage: {} }), '[Imagem]');
    assert.equal(extractMessageText({ audioMessage: {} }), '[Áudio]');
    assert.equal(extractMessageText({ protocolMessage: { type: 0 } }), null);
    assert.equal(extractMessageText(null), null);
  });

  it('computes exponential backoff capped at <= 60s', () => {
    const delays = [0, 1, 2, 3, 4, 5, 6, 7].map((attempt) =>
      calculateBackoffMs(attempt, { random: () => 1 }),
    );
    assert.deepEqual(delays, [2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);

    for (let attempt = 0; attempt < 10; attempt++) {
      const low = calculateBackoffMs(attempt, { random: () => 0 });
      const high = calculateBackoffMs(attempt, { random: () => 1 });
      assert.ok(low > 0 && low <= 60_000);
      assert.ok(high >= low && high <= 60_000);
    }
  });
});

describe('bridge lifecycle and PhoneBox push', () => {
  it('E01-REQ-05: emits qr_required, renders QR via qrcode-terminal, never passes printQRInTerminal, and enforces 0700/0600 auth permissions', async () => {
    const { env } = createTempEnv();
    const { logger, entries } = createLogSpy();
    const { makeWASocket, socketConfigs } = createMockSocketFactory();
    const qrCalls = [];
    const pushes = [];

    const bridge = createBridge({
      env,
      logger,
      makeWASocket,
      useMultiFileAuthState: createMockAuthState(),
      qrcodeTerminal: {
        generate: (qr, opts) => qrCalls.push({ qr, opts }),
      },
      fetchImpl: async (url, init) => {
        pushes.push({ url, body: JSON.parse(init.body) });
        return { ok: true, status: 200 };
      },
    });

    await bridge.connect();

    // Never passes deprecated printQRInTerminal
    assert.equal(socketConfigs.length, 1);
    assert.equal('printQRInTerminal' in socketConfigs[0], false);

    // Auth dir is 0700 and auth file is 0600
    const { stateDir, authDir } = getPaths(env);
    assert.equal(fs.statSync(stateDir).mode & 0o777, 0o700);
    assert.equal(fs.statSync(authDir).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(authDir, 'creds.json')).mode & 0o777, 0o600);

    const secretQr = '2@SECRET_QR_TOKEN_VALUE_DO_NOT_LOG';
    await bridge.handleConnectionUpdate({ qr: secretQr });

    assert.equal(qrCalls.length, 1);
    assert.equal(qrCalls[0].qr, secretQr);
    assert.deepEqual(qrCalls[0].opts, { small: true });
    assert.equal(bridge.getStatus(), 'qr_required');
    assert.equal(pushes.length, 1);
    assert.equal(pushes[0].body.status, 'qr_required');

    // QR string must never appear in logs
    assert.equal(JSON.stringify(entries).includes(secretQr), false);
    bridge.stop();
  });

  it('E01-REQ-06: emits reconnecting and schedules exponential backoff up to 60s on non-logout disconnect', async () => {
    const { env } = createTempEnv();
    const { logger } = createLogSpy();
    const { makeWASocket } = createMockSocketFactory();
    const scheduled = [];
    const pushes = [];

    const bridge = createBridge({
      env,
      logger,
      makeWASocket,
      useMultiFileAuthState: createMockAuthState(),
      random: () => 1,
      setTimeoutFn: (fn, delay) => {
        const handle = { fn, delay, cleared: false };
        scheduled.push(handle);
        return handle;
      },
      clearTimeoutFn: (handle) => {
        if (handle) handle.cleared = true;
      },
      fetchImpl: async (_url, init) => {
        pushes.push(JSON.parse(init.body));
        return { ok: true, status: 200 };
      },
    });

    await bridge.connect();

    for (let i = 0; i < 6; i++) {
      await bridge.handleConnectionUpdate({
        connection: 'close',
        lastDisconnect: { error: { output: { statusCode: 500 } } },
      });
    }

    assert.equal(bridge.getStatus(), 'reconnecting');
    assert.deepEqual(
      scheduled.map((s) => s.delay),
      [2000, 4000, 8000, 16000, 32000, 60000],
    );
    assert.equal(pushes.every((p) => p.status === 'reconnecting'), true);

    // After connection opens, backoff resets to 2000ms
    await bridge.handleConnectionUpdate({ connection: 'open' });
    assert.equal(bridge.getStatus(), 'connected');
    await bridge.handleConnectionUpdate({
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: 503 } } },
    });
    assert.equal(scheduled.at(-1).delay, 2000);

    bridge.stop();
  });

  it('E01-REQ-07: emits logged_out and schedules zero retries on DisconnectReason.loggedOut', async () => {
    const { env } = createTempEnv();
    const { logger } = createLogSpy();
    const { makeWASocket } = createMockSocketFactory();
    const scheduled = [];
    const pushes = [];

    const bridge = createBridge({
      env,
      logger,
      makeWASocket,
      useMultiFileAuthState: createMockAuthState(),
      disconnectReason: { loggedOut: 401 },
      setTimeoutFn: (fn, delay) => {
        scheduled.push({ fn, delay });
        return { fn, delay };
      },
      clearTimeoutFn: () => {},
      fetchImpl: async (_url, init) => {
        pushes.push(JSON.parse(init.body));
        return { ok: true, status: 200 };
      },
    });

    await bridge.connect();
    await bridge.handleConnectionUpdate({
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: 401 } } },
    });

    assert.equal(bridge.getStatus(), 'logged_out');
    assert.equal(scheduled.length, 0);
    assert.equal(pushes.length, 1);
    assert.equal(pushes[0].status, 'logged_out');
    bridge.stop();
  });

  it('E01-REQ-08 & E01-REQ-09: accepts PN, LID, and Group chats, ignores broadcasts/newsletters, and clears unread on fromMe', async () => {
    const { env } = createTempEnv();
    const { logger } = createLogSpy();
    let groupMetaCalls = 0;
    const { makeWASocket } = createMockSocketFactory({
      groupMetadata: async (jid) => {
        groupMetaCalls += 1;
        return { subject: jid === '120363000000000@g.us' ? 'Família' : 'Outro' };
      },
      getPNForLID: async (lid) =>
        lid === '999999@lid' ? '5511977776666@s.whatsapp.net' : null,
    });
    const pushes = [];

    const bridge = createBridge({
      env,
      logger,
      makeWASocket,
      useMultiFileAuthState: createMockAuthState(),
      fetchImpl: async (_url, init) => {
        pushes.push(JSON.parse(init.body));
        return { ok: true, status: 200 };
      },
    });

    await bridge.connect();

    // Non-notify upsert is ignored
    const ignoredAppend = await bridge.handleMessagesUpsert({
      type: 'append',
      messages: [
        {
          key: { remoteJid: '5511911112222@s.whatsapp.net', fromMe: false },
          pushName: 'Histórico',
          message: { conversation: 'Antiga' },
          messageTimestamp: 1_700_000_000,
        },
      ],
    });
    assert.equal(ignoredAppend, false);

    // Notify batch with PN, LID (remoteJidAlt), LID (lidMapping), Group, broadcast, newsletter
    const changed = await bridge.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '5511999998888@s.whatsapp.net', fromMe: false },
          pushName: 'Alice',
          message: { conversation: 'Oi!' },
          messageTimestamp: 1_700_000_100,
        },
        {
          key: {
            remoteJid: '123456@lid',
            remoteJidAlt: '5511988887777@s.whatsapp.net',
            fromMe: false,
          },
          pushName: 'Bruno',
          message: { extendedTextMessage: { text: 'Cheguei' } },
          messageTimestamp: 1_700_000_200,
        },
        {
          key: { remoteJid: '999999@lid', fromMe: false },
          pushName: 'Carla',
          message: { conversation: 'Tudo certo?' },
          messageTimestamp: 1_700_000_250,
        },
        {
          key: { remoteJid: '120363000000000@g.us', fromMe: false },
          pushName: 'João',
          message: { conversation: 'Almoço às 12h' },
          messageTimestamp: 1_700_000_300,
        },
        {
          key: { remoteJid: 'status@broadcast', fromMe: false },
          pushName: 'Status',
          message: { conversation: 'Ignorar status' },
          messageTimestamp: 1_700_000_400,
        },
        {
          key: { remoteJid: '120363999@newsletter', fromMe: false },
          pushName: 'Canal',
          message: { conversation: 'Ignorar canal' },
          messageTimestamp: 1_700_000_500,
        },
        {
          key: { remoteJid: '5511900000000@s.whatsapp.net', fromMe: true },
          message: { conversation: 'fromMe para chat não rastreado' },
          messageTimestamp: 1_700_000_600,
        },
      ],
    });
    assert.equal(changed, true);

    const persisted = loadState(env);
    assert.equal(persisted.chats.length, 4);

    const groupChat = persisted.chats.find((c) => c.jid === '120363000000000@g.us');
    assert.equal(groupChat.isGroup, true);
    assert.equal(groupChat.name, 'Família');
    assert.equal(groupChat.lastMessage, 'João: Almoço às 12h');
    assert.equal(groupChat.phone, null);
    assert.equal(groupChat.unread, true);

    const lidAltChat = persisted.chats.find((c) => c.jid === '123456@lid');
    assert.equal(lidAltChat.phone, '5511988887777');
    assert.equal(lidAltChat.isGroup, false);

    const lidMappedChat = persisted.chats.find((c) => c.jid === '999999@lid');
    assert.equal(lidMappedChat.phone, '5511977776666');

    const pnChat = persisted.chats.find((c) => c.jid === '5511999998888@s.whatsapp.net');
    assert.equal(pnChat.phone, '5511999998888');
    assert.equal(pnChat.unread, true);

    // Second group message uses cached groupMetadata (no extra call)
    await bridge.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '120363000000000@g.us', fromMe: false },
          pushName: 'Maria',
          message: { conversation: 'Beleza!' },
          messageTimestamp: 1_700_000_700,
        },
      ],
    });
    assert.equal(groupMetaCalls, 1);

    // E01-REQ-09: fromMe on tracked chat updates lastMessage with "Você: " and sets unread=false
    await bridge.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '5511999998888@s.whatsapp.net', fromMe: true },
          message: { conversation: 'Já estou indo' },
          messageTimestamp: 1_700_000_800,
        },
      ],
    });

    const afterFromMe = loadState(env).chats.find((c) => c.jid === '5511999998888@s.whatsapp.net');
    assert.equal(afterFromMe.chatId, pnChat.chatId);
    assert.equal(afterFromMe.name, 'Alice');
    assert.equal(afterFromMe.lastMessage, 'Você: Já estou indo');
    assert.equal(afterFromMe.unread, false);

    const latestPush = pushes.at(-1);
    const pushedGroup = latestPush.items.find((i) => i.chatId === groupChat.chatId);
    const pushedPn = latestPush.items.find((i) => i.chatId === pnChat.chatId);
    assert.equal(pushedGroup.isGroup, true);
    assert.equal(pushedGroup.hasPhone, false);
    assert.equal(pushedPn.hasPhone, true);
    assert.equal('phone' in pushedPn, false);
    assert.equal('jid' in pushedPn, false);

    bridge.stop();
  });

  it('E01-REQ-10 & E01-REQ-11: posts < 16 KiB payload for 15x500-char chats to mock PhoneBox and logs latencyMs/payloadBytes without PII', async () => {
    const { env } = createTempEnv();
    const { logger, entries } = createLogSpy();
    const { makeWASocket } = createMockSocketFactory();
    const mockPhoneBox = await startMockPhoneBoxServer();

    const bridge = createBridge({
      env,
      logger,
      makeWASocket,
      useMultiFileAuthState: createMockAuthState(),
      phoneboxBaseUrl: mockPhoneBox.baseUrl,
    });

    await bridge.connect();
    await bridge.handleConnectionUpdate({ connection: 'open' });

    const messages = [];
    for (let i = 1; i <= MAX_CHATS; i++) {
      const phone = `55119876543${String(i).padStart(2, '0')}`;
      messages.push({
        key: { remoteJid: `${phone}@s.whatsapp.net`, fromMe: false },
        pushName: `Contato Secreto ${i} ${'N'.repeat(80)}`,
        message: { conversation: `SEGREDO_${i}_${'X'.repeat(500)}` },
        messageTimestamp: 1_700_001_000 + i,
      });
    }

    await bridge.handleMessagesUpsert({ type: 'notify', messages });

    const lastReq = mockPhoneBox.received.at(-1);
    assert.equal(lastReq.method, 'POST');
    assert.equal(lastReq.url, '/api/push/whatsapp_recentes');
    assert.ok(lastReq.byteLength < 16 * 1024, `expected < 16 KiB, got ${lastReq.byteLength}`);
    assert.ok(lastReq.byteLength < MAX_PUSH_BYTES);
    assert.equal(lastReq.body.status, 'connected');
    assert.equal(lastReq.body.aiEnabled, false);
    assert.deepEqual(lastReq.body.quickReplies, DEFAULT_QUICK_REPLIES);
    assert.equal(lastReq.body.items.length, MAX_CHATS);

    const pushOkLogs = entries.filter((e) => e.event === 'push_ok');
    assert.ok(pushOkLogs.length >= 1);
    const lastPushLog = pushOkLogs.at(-1);
    assert.equal(lastPushLog.status, 'connected');
    assert.equal(typeof lastPushLog.latencyMs, 'number');
    assert.equal(lastPushLog.payloadBytes, lastReq.byteLength);

    // Zero PII in structured logs
    const serializedLogs = JSON.stringify(entries);
    assert.equal(serializedLogs.includes('SEGREDO_'), false);
    assert.equal(serializedLogs.includes('Contato Secreto'), false);
    assert.equal(serializedLogs.includes('5511987654301'), false);

    bridge.stop();
  });

  it('survives temporary PhoneBox push failures (HTTP 503 and network errors) without crashing', async () => {
    const { env } = createTempEnv();
    const { logger, entries } = createLogSpy();
    const { makeWASocket } = createMockSocketFactory();
    const failingServer = await startMockPhoneBoxServer((_req, res) => {
      res.writeHead(503, { 'content-type': 'text/plain' });
      res.end('restarting');
    });

    const bridge = createBridge({
      env,
      logger,
      makeWASocket,
      useMultiFileAuthState: createMockAuthState(),
      phoneboxBaseUrl: failingServer.baseUrl,
    });

    const res503 = await bridge.pushState();
    assert.equal(res503.ok, false);
    assert.equal(res503.httpStatus, 503);

    // Network failure (unreachable fetch)
    const offlineBridge = createBridge({
      env,
      logger,
      makeWASocket,
      useMultiFileAuthState: createMockAuthState(),
      fetchImpl: async () => {
        const err = new Error('connect ECONNREFUSED');
        err.code = 'ECONNREFUSED';
        throw err;
      },
    });

    const resOffline = await offlineBridge.pushState();
    assert.equal(resOffline.ok, false);
    assert.equal(resOffline.httpStatus, null);

    const failedLogs = entries.filter((e) => e.event === 'push_failed');
    assert.equal(failedLogs.length, 2);
    assert.equal(typeof failedLogs[0].latencyMs, 'number');
    assert.equal(typeof failedLogs[0].payloadBytes, 'number');

    bridge.stop();
    offlineBridge.stop();
  });

  it('serializePushPayload trims tail items if a payload ever exceeds maxBytes', () => {
    const payload = buildPushPayload({
      status: 'connected',
      state: {
        chats: Array.from({ length: 10 }, (_, idx) => ({
          chatId: idx + 1,
          jid: `${idx}@lid`,
          phone: null,
          name: `Chat ${idx + 1}`,
          lastMessage: 'A'.repeat(140),
          isGroup: false,
          unread: true,
          updatedAt: 1000 + idx,
        })),
      },
      quickReplies: DEFAULT_QUICK_REPLIES,
    });

    const { payloadBytes, itemCount } = serializePushPayload(payload, 900);
    assert.ok(payloadBytes < 900);
    assert.ok(itemCount < 10);
  });

  it('ignores stale socket events after reconnect', async () => {
    const { env } = createTempEnv();
    const { logger } = createLogSpy();
    const { makeWASocket, sockets } = createMockSocketFactory();
    const scheduled = [];

    const bridge = createBridge({
      env,
      logger,
      makeWASocket,
      useMultiFileAuthState: createMockAuthState(),
      setTimeoutFn: (fn, delay) => {
        const handle = { fn, delay };
        scheduled.push(handle);
        return handle;
      },
      clearTimeoutFn: () => {},
      fetchImpl: async () => ({ ok: true, status: 200 }),
    });

    await bridge.connect();
    const firstSock = sockets[0];
    await bridge.connect();
    const secondSock = sockets[1];

    secondSock.ev.emit('connection.update', { connection: 'open' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(bridge.getStatus(), 'connected');

    // Delayed close from stale firstSock must be ignored
    firstSock.ev.emit('connection.update', {
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: 401 } } },
    });
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(bridge.getStatus(), 'connected');
    assert.equal(scheduled.length, 0);
    bridge.stop();
  });
});
