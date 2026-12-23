import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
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
import {
  CLEAR_ALL_REPLY_ID,
  DEFAULT_QUICK_REPLIES,
  DISMISS_REPLY_ID,
  MAX_CHATS,
  getPaths,
} from '../src/config.mjs';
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
  const sentMessages = [];

  function makeWASocket(config) {
    socketConfigs.push(config);
    const ev = new EventEmitter();
    const sock = {
      ev,
      end: () => {},
      sendMessage:
        overrides.sendMessage ??
        (async (jid, content) => {
          sentMessages.push({ jid, content });
          return { key: { remoteJid: jid, fromMe: true }, message: content };
        }),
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

  return { makeWASocket, sockets, socketConfigs, sentMessages };
}

function sendUnixSocketRequest(
  socketPath,
  { method = 'POST', urlPath = '/reply', rawBody, json, headers = {}, chunked = false } = {},
) {
  const bodyStr = rawBody !== undefined ? rawBody : json !== undefined ? JSON.stringify(json) : '';
  const finalHeaders = {
    'content-type': 'application/json',
    ...headers,
  };
  if (!chunked) {
    finalHeaders['content-length'] = Buffer.byteLength(bodyStr, 'utf8');
  }
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath,
        path: urlPath,
        method,
        headers: finalHeaders,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let body = null;
          try {
            body = JSON.parse(text);
          } catch {
            body = null;
          }
          resolve({ statusCode: res.statusCode, body, rawBody: text });
        });
      },
    );
    req.on('error', reject);
    if (bodyStr.length > 0) {
      req.write(bodyStr);
    }
    req.end();
  });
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

describe('IPC Unix socket /reply (E01-REQ-12, E01-REQ-13, INV-2)', () => {
  it('E01-REQ-12 & INV-2: enforces 0700/0600 Unix socket with zero TCP ports and delivers reply to exact chatId under concurrent message race', async () => {
    const { env } = createTempEnv();
    const { logger, entries } = createLogSpy();
    const { makeWASocket, sentMessages } = createMockSocketFactory();
    const mockPhoneBox = await startMockPhoneBoxServer();
    const paths = getPaths(env);

    // Pre-seed an orphan dead Unix socket to verify safe cleanup on startup
    fs.mkdirSync(paths.runtimeDir, { recursive: true, mode: 0o755 });
    const deadServer = net.createServer();
    await new Promise((resolve) => deadServer.listen(paths.socketPath, resolve));
    // Simulate orphan socket left behind on disk after SIGKILL by hardlinking before close
    const orphanCopy = `${paths.socketPath}.orphan`;
    fs.linkSync(paths.socketPath, orphanCopy);
    await new Promise((resolve) => deadServer.close(resolve));
    fs.renameSync(orphanCopy, paths.socketPath);
    assert.equal(fs.lstatSync(paths.socketPath).isSocket(), true);

    const bridge = createBridge({
      env,
      logger,
      makeWASocket,
      useMultiFileAuthState: createMockAuthState(),
      phoneboxBaseUrl: mockPhoneBox.baseUrl,
    });

    await bridge.connect();
    await bridge.handleConnectionUpdate({ connection: 'open' });

    // INV-2: runtimeDir is 0700, bridge.sock is 0600 Unix socket, address() is socketPath string (never TCP { port })
    assert.equal(fs.statSync(paths.runtimeDir).mode & 0o777, 0o700);
    const sockStat = fs.lstatSync(paths.socketPath);
    assert.equal(sockStat.isSocket(), true);
    assert.equal(sockStat.mode & 0o777, 0o600);
    assert.equal(bridge.getIpcServer().address(), paths.socketPath);

    // 1. João arrives first -> chatId = 1
    await bridge.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '5511911111111@s.whatsapp.net', fromMe: false },
          pushName: 'João',
          message: { conversation: 'Consegue falar agora?' },
          messageTimestamp: 1_700_010_000,
        },
      ],
    });

    // 2. Concurrent race: Maria arrives right before user tap reaches /reply -> Maria becomes index 0 (chatId = 2)
    await bridge.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '5511922222222@s.whatsapp.net', fromMe: false },
          pushName: 'Maria',
          message: { conversation: 'Oi, chegou minha msg no topo!' },
          messageTimestamp: 1_700_010_005,
        },
      ],
    });

    assert.equal(loadState(env).chats[0].name, 'Maria');
    assert.equal(loadState(env).chats[0].chatId, 2);

    // 3. User tap for João (chatId = 1, replyId = 1 -> "já te respondo")
    const res = await sendUnixSocketRequest(paths.socketPath, {
      json: { chatId: 1, replyId: 1 },
    });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { ok: true });
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].jid, '5511911111111@s.whatsapp.net');
    assert.deepEqual(sentMessages[0].content, { text: DEFAULT_QUICK_REPLIES[0].text });

    // State and latest PhoneBox push reflect unread=false and "Você: ..." on João while Maria stays unread=true
    const afterState = loadState(env);
    const joao = afterState.chats.find((c) => c.chatId === 1);
    const maria = afterState.chats.find((c) => c.chatId === 2);
    assert.equal(joao.unread, false);
    assert.equal(joao.lastMessage, `Você: ${DEFAULT_QUICK_REPLIES[0].text}`);
    assert.equal(maria.unread, true);

    const lastPush = mockPhoneBox.received.at(-1).body;
    const pushedJoao = lastPush.items.find((i) => i.chatId === 1);
    assert.equal(pushedJoao.unread, false);
    assert.equal(pushedJoao.lastMessage, `Você: ${DEFAULT_QUICK_REPLIES[0].text}`);

    // Zero PII in logs
    const serializedLogs = JSON.stringify(entries);
    assert.equal(serializedLogs.includes('5511911111111'), false);
    assert.equal(serializedLogs.includes('João'), false);
    assert.equal(serializedLogs.includes(DEFAULT_QUICK_REPLIES[0].text), false);

    bridge.stop();
    assert.equal(fs.existsSync(paths.socketPath), false);
  });

  it('E01-REQ-13: rejects missing chatId (404), invalid replyId/JSON (400), oversized/wrong-route requests (413/404), and disconnected state (503) without sending', async () => {
    const { env } = createTempEnv();
    const { logger } = createLogSpy();
    const { makeWASocket, sentMessages } = createMockSocketFactory();
    const paths = getPaths(env);

    const bridge = createBridge({
      env,
      logger,
      makeWASocket,
      useMultiFileAuthState: createMockAuthState(),
      setTimeoutFn: () => ({}),
      clearTimeoutFn: () => {},
      fetchImpl: async () => ({ ok: true, status: 200 }),
    });

    await bridge.connect();
    await bridge.handleConnectionUpdate({ connection: 'open' });

    await bridge.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '123456@lid', fromMe: false },
          pushName: 'Ana',
          message: { conversation: 'Tudo bem?' },
          messageTimestamp: 1_700_020_000,
        },
      ],
    });

    // Missing chatId -> 404 NO_CHAT
    const noChat = await sendUnixSocketRequest(paths.socketPath, {
      json: { chatId: 999, replyId: 1 },
    });
    assert.equal(noChat.statusCode, 404);
    assert.deepEqual(noChat.body, { ok: false, code: 'NO_CHAT' });

    // Unknown replyId (99) -> 400 BAD_REPLY
    const badReply = await sendUnixSocketRequest(paths.socketPath, {
      json: { chatId: 1, replyId: 99 },
    });
    assert.equal(badReply.statusCode, 400);
    assert.deepEqual(badReply.body, { ok: false, code: 'BAD_REPLY' });

    // Out-of-range chatId -> 400 BAD_REQUEST
    const badChatId = await sendUnixSocketRequest(paths.socketPath, {
      json: { chatId: -1, replyId: 1 },
    });
    assert.equal(badChatId.statusCode, 400);
    assert.deepEqual(badChatId.body, { ok: false, code: 'BAD_REQUEST' });

    // Malformed JSON -> 400 BAD_REQUEST
    const badJson = await sendUnixSocketRequest(paths.socketPath, {
      rawBody: '{invalid-json',
    });
    assert.equal(badJson.statusCode, 400);
    assert.deepEqual(badJson.body, { ok: false, code: 'BAD_REQUEST' });

    // Wrong route or method -> 404
    const wrongRoute = await sendUnixSocketRequest(paths.socketPath, {
      method: 'GET',
      urlPath: '/reply',
    });
    assert.equal(wrongRoute.statusCode, 404);

    // Oversized body > 1 KiB (with Content-Length and chunked stream) -> 413
    const tooLarge = await sendUnixSocketRequest(paths.socketPath, {
      rawBody: JSON.stringify({ chatId: 1, replyId: 1, pad: 'X'.repeat(1200) }),
    });
    assert.equal(tooLarge.statusCode, 413);

    const tooLargeChunked = await sendUnixSocketRequest(paths.socketPath, {
      rawBody: JSON.stringify({ chatId: 1, replyId: 1, pad: 'Y'.repeat(1200) }),
      chunked: true,
    });
    assert.equal(tooLargeChunked.statusCode, 413);

    // Bridge in reconnecting -> 503 DISCONNECTED
    await bridge.handleConnectionUpdate({
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: 500 } } },
    });
    assert.equal(bridge.getStatus(), 'reconnecting');

    const disconnected = await sendUnixSocketRequest(paths.socketPath, {
      json: { chatId: 1, replyId: 1 },
    });
    assert.equal(disconnected.statusCode, 503);
    assert.deepEqual(disconnected.body, { ok: false, code: 'DISCONNECTED' });

    // Zero outbound messages sent across all negative cases
    assert.equal(sentMessages.length, 0);

    bridge.stop();
  });

  it('refuses to clobber an active live bridge socket (EADDRINUSE)', async () => {
    const { env } = createTempEnv();
    const { makeWASocket } = createMockSocketFactory();

    const firstBridge = createBridge({
      env,
      makeWASocket,
      useMultiFileAuthState: createMockAuthState(),
      fetchImpl: async () => ({ ok: true, status: 200 }),
    });
    await firstBridge.connect();

    const secondBridge = createBridge({
      env,
      makeWASocket,
      useMultiFileAuthState: createMockAuthState(),
      fetchImpl: async () => ({ ok: true, status: 200 }),
    });

    await assert.rejects(() => secondBridge.connect(), { code: 'EADDRINUSE' });

    secondBridge.stop();
    firstBridge.stop();
  });

  it('dismisses a chat via replyId=98 over Unix socket without sending any WhatsApp message and preserves monotonic nextChatId', async () => {
    const { env } = createTempEnv();
    const { logger } = createLogSpy();
    const { makeWASocket, sentMessages } = createMockSocketFactory();
    const mockPhoneBox = await startMockPhoneBoxServer();
    const paths = getPaths(env);

    const bridge = createBridge({
      env,
      logger,
      makeWASocket,
      useMultiFileAuthState: createMockAuthState(),
      phoneboxBaseUrl: mockPhoneBox.baseUrl,
    });

    await bridge.connect();
    await bridge.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '5511911110001@s.whatsapp.net', fromMe: false },
          pushName: 'Contato 1',
          message: { conversation: 'Oi 1' },
          messageTimestamp: 1_700_030_000,
        },
        {
          key: { remoteJid: '5511911110002@s.whatsapp.net', fromMe: false },
          pushName: 'Contato 2',
          message: { conversation: 'Oi 2' },
          messageTimestamp: 1_700_030_010,
        },
      ],
    });

    // Works even while not connected to WhatsApp (local queue cleanup only)
    const dismissRes = await sendUnixSocketRequest(paths.socketPath, {
      json: { chatId: 1, replyId: DISMISS_REPLY_ID },
    });
    assert.equal(dismissRes.statusCode, 200);
    assert.deepEqual(dismissRes.body, { ok: true });
    assert.equal(sentMessages.length, 0);

    const stateAfter = loadState(env);
    assert.equal(stateAfter.chats.length, 1);
    assert.equal(stateAfter.chats[0].chatId, 2);
    assert.equal(stateAfter.nextChatId, 3); // INV-1: monotonic, never reused

    const lastPush = mockPhoneBox.received.at(-1).body;
    assert.deepEqual(
      lastPush.items.map((i) => i.chatId),
      [2],
    );

    // Second dismiss on same chatId returns 404 NO_CHAT
    const repeatRes = await sendUnixSocketRequest(paths.socketPath, {
      json: { chatId: 1, replyId: DISMISS_REPLY_ID },
    });
    assert.equal(repeatRes.statusCode, 404);
    assert.deepEqual(repeatRes.body, { ok: false, code: 'NO_CHAT' });

    // Clear all remaining chats via replyId=97 preserving monotonic nextChatId
    const clearAllRes = await sendUnixSocketRequest(paths.socketPath, {
      json: { chatId: 1, replyId: CLEAR_ALL_REPLY_ID },
    });
    assert.equal(clearAllRes.statusCode, 200);
    assert.deepEqual(clearAllRes.body, { ok: true });
    assert.equal(sentMessages.length, 0);
    assert.equal(loadState(env).chats.length, 0);
    assert.equal(loadState(env).nextChatId, 3);
    assert.deepEqual(mockPhoneBox.received.at(-1).body.items, []);

    bridge.stop();
  });
});
