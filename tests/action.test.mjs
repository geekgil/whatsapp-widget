import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { getPaths } from '../src/config.mjs';
import { createEmptyState, saveState, upsertChat } from '../src/state.mjs';
import { spawnBrowserOpen } from '../bin/wpp-action.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ACTION_BIN = path.resolve(__dirname, '../bin/wpp-action.mjs');

const tempDirs = [];
const activeServers = [];

function createActionSandbox(phoneboxBaseUrl = 'http://127.0.0.1:1') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phonebox-wpp-action-test-'));
  tempDirs.push(root);

  const home = path.join(root, 'home');
  const stateHome = path.join(root, 'state');
  const configHome = path.join(root, 'config');
  const runtimeDir = path.join(root, 'runtime');
  const binDir = path.join(root, 'bin');
  const openLogFile = path.join(root, 'xdg-open.log');

  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });

  // Stub xdg-open executable writing each opened URL to openLogFile
  const stubPath = path.join(binDir, 'xdg-open');
  fs.writeFileSync(
    stubPath,
    `#!/bin/sh\nprintf '%s\\n' "$1" >> "${openLogFile}"\nexit 0\n`,
    { mode: 0o755 },
  );
  fs.chmodSync(stubPath, 0o755);

  const env = {
    HOME: home,
    XDG_STATE_HOME: stateHome,
    XDG_CONFIG_HOME: configHome,
    XDG_RUNTIME_DIR: runtimeDir,
    PHONEBOX_BASE_URL: phoneboxBaseUrl,
    PATH: `${binDir}:${process.env.PATH || '/usr/bin:/bin'}`,
  };

  return { root, env, openLogFile, binDir };
}

function runCli(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ACTION_BIN, ...args], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.once('error', reject);
    child.once('close', (status) => {
      resolve({ status, stdout, stderr });
    });
  });
}

async function waitForLoggedUrl(openLogFile, timeoutMs = 1_500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(openLogFile)) {
      const content = fs.readFileSync(openLogFile, 'utf8').trim();
      if (content.length > 0) return content.split('\n');
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  return [];
}

async function startMockUnixReplyServer(socketPath, handler) {
  fs.mkdirSync(path.dirname(socketPath), { recursive: true, mode: 0o700 });
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      requests.push({ method: req.method, url: req.url, body: parsed });
      if (handler) {
        handler(req, res, parsed);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });

  await new Promise((resolve) => server.listen(socketPath, resolve));
  fs.chmodSync(socketPath, 0o600);
  activeServers.push(server);
  return { server, requests };
}

async function startMockNotifyServer() {
  const notifications = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      notifications.push({
        method: req.method,
        url: req.url,
        body: JSON.parse(raw),
        raw,
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  activeServers.push(server);
  const { port } = server.address();
  return { baseUrl: `http://127.0.0.1:${port}`, notifications };
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const server = activeServers.pop();
    await new Promise((resolve) => server.close(resolve));
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe('bin/wpp-action.mjs CLI dispatcher (Story 3.1)', () => {
  it('E03-REQ-01 & E03-REQ-02: opens send?phone=<E.164> when phone exists and falls back to https://web.whatsapp.com/ for @lid/group without phone', async () => {
    const notifyServer = await startMockNotifyServer();
    const { env, openLogFile } = createActionSandbox(notifyServer.baseUrl);

    const state = createEmptyState();
    state.nextChatId = 12;
    upsertChat(state, {
      jid: '5511999999999@s.whatsapp.net',
      phone: '5511999999999',
      name: 'João Secreto',
      lastMessage: 'Mensagem privada',
      unread: true,
      updatedAt: 1_700_000_000_000,
    });
    upsertChat(state, {
      jid: '12345@lid',
      phone: null,
      name: 'Contato LID',
      lastMessage: 'Oi via LID',
      unread: true,
      updatedAt: 1_700_000_010_000,
    });
    saveState(state, env);

    // E03-REQ-01: chatId=12 has valid E.164 phone
    const res12 = await runCli(['open', '12'], env);
    assert.equal(res12.status, 0, `stderr: ${res12.stderr}`);
    const urlsAfter12 = await waitForLoggedUrl(openLogFile);
    assert.deepEqual(urlsAfter12, ['https://web.whatsapp.com/send?phone=5511999999999']);

    // E03-REQ-02: chatId=13 is @lid without phone -> fallback to https://web.whatsapp.com/
    fs.unlinkSync(openLogFile);
    const res13 = await runCli(['open', '13'], env);
    assert.equal(res13.status, 0, `stderr: ${res13.stderr}`);
    const urlsAfter13 = await waitForLoggedUrl(openLogFile);
    assert.deepEqual(urlsAfter13, ['https://web.whatsapp.com/']);

    // OQ-3: Zero notifications sent on success
    assert.equal(notifyServer.notifications.length, 0);
  });

  it('E03-REQ-03: decodes chatId*100+replyId and POSTs { chatId, replyId } over bridge.sock', async () => {
    const notifyServer = await startMockNotifyServer();
    const { env } = createActionSandbox(notifyServer.baseUrl);
    const { socketPath } = getPaths(env);
    const mockIpc = await startMockUnixReplyServer(socketPath);

    const res = await runCli(['reply', '1201'], env);
    assert.equal(res.status, 0, `stderr: ${res.stderr}`);
    assert.equal(mockIpc.requests.length, 1);
    assert.equal(mockIpc.requests[0].method, 'POST');
    assert.equal(mockIpc.requests[0].url, '/reply');
    assert.deepEqual(mockIpc.requests[0].body, { chatId: 12, replyId: 1 });
    assert.equal(notifyServer.notifications.length, 0);
  });

  it('E03-REQ-04 & OQ-3: exits non-zero, emits zero PII on stderr, and notifies PhoneBox /api/notify on invalid args, missing chatId, or missing socket', async () => {
    const notifyServer = await startMockNotifyServer();
    const { env } = createActionSandbox(notifyServer.baseUrl);

    const state = createEmptyState();
    upsertChat(state, {
      jid: '5511988887777@s.whatsapp.net',
      phone: '5511988887777',
      name: 'Nome Confidencial',
      lastMessage: 'Texto Super Secreto',
      unread: true,
      updatedAt: 1_700_000_000_000,
    });
    saveState(state, env);

    const badCases = [
      ['reply', 'abc'],
      ['open', '-1'],
      ['open', '999'],
      ['reply', '101'], // socket is absent!
      ['unknown', '1'],
      ['open'],
    ];

    for (const args of badCases) {
      const res = await runCli(args, env);
      assert.notEqual(res.status, 0, `expected non-zero exit for args=${args.join(' ')}`);
      assert.equal(res.stderr.includes('5511988887777'), false);
      assert.equal(res.stderr.includes('Nome Confidencial'), false);
      assert.equal(res.stderr.includes('Texto Super Secreto'), false);
    }

    // OQ-3: Failures sent notifications to /api/notify without PII
    assert.ok(notifyServer.notifications.length >= 4);
    assert.equal(
      notifyServer.notifications.every((n) => n.url === '/api/notify' && n.method === 'POST'),
      true,
    );
    const notifyDump = JSON.stringify(notifyServer.notifications);
    assert.equal(notifyDump.includes('5511988887777'), false);
    assert.equal(notifyDump.includes('Texto Super Secreto'), false);
  });

  it('Option B: dispatches hybrid firefoxpwa args when configured and falls back to xdg-open on ENOENT', async () => {
    const notifyServer = await startMockNotifyServer();
    const { env, openLogFile, binDir, root } = createActionSandbox(notifyServer.baseUrl);
    const ffpwaLogFile = path.join(root, 'ffpwa.log');

    const siteId = '01M4XBAMJ8W4V33AD11TEKQGFY';
    const profileId = '01M4XBAM669F3EV0ZR2PNKEA93';
    const ffpwaConfigDir = path.join(env.HOME, '.local', 'share', 'firefoxpwa');
    fs.mkdirSync(ffpwaConfigDir, { recursive: true });
    fs.writeFileSync(
      path.join(ffpwaConfigDir, 'config.json'),
      JSON.stringify({
        sites: {
          [siteId]: {
            ulid: siteId,
            profile: profileId,
            config: { document_url: 'https://web.whatsapp.com/' },
            manifest: { scope: 'https://web.whatsapp.com/', start_url: 'https://web.whatsapp.com/' },
          },
        },
      }),
      'utf8',
    );

    const ffpwaStub = path.join(binDir, 'firefoxpwa');
    fs.writeFileSync(ffpwaStub, `#!/bin/sh\nprintf '%s\\n' "$*" >> "${ffpwaLogFile}"\nexit 0\n`, {
      mode: 0o755,
    });
    fs.chmodSync(ffpwaStub, 0o755);

    const state = createEmptyState();
    state.nextChatId = 20;
    upsertChat(state, {
      jid: '5511999999999@s.whatsapp.net',
      phone: '5511999999999',
      name: 'Contato E164',
      lastMessage: 'Oi',
      unread: true,
      updatedAt: 1_700_000_000_000,
    });
    upsertChat(state, {
      jid: '120363000000000000@g.us',
      phone: null,
      name: 'Grupo Teste',
      lastMessage: 'Olá grupo',
      unread: true,
      updatedAt: 1_700_000_010_000,
    });
    saveState(state, env);

    // 1:1 with E.164 phone -> --url deep-link
    const resPhone = await runCli(['open', '20'], env);
    assert.equal(resPhone.status, 0, `stderr: ${resPhone.stderr}`);
    const ffpwaPhoneLogs = await waitForLoggedUrl(ffpwaLogFile);
    assert.deepEqual(ffpwaPhoneLogs, [
      `site launch ${siteId} --url https://web.whatsapp.com/send?phone=5511999999999`,
    ]);
    assert.equal(fs.existsSync(openLogFile), false);

    // Group / @lid without phone -> no --url (focus without reload)
    fs.unlinkSync(ffpwaLogFile);
    const resGroup = await runCli(['open', '21'], env);
    assert.equal(resGroup.status, 0, `stderr: ${resGroup.stderr}`);
    const ffpwaGroupLogs = await waitForLoggedUrl(ffpwaLogFile);
    assert.deepEqual(ffpwaGroupLogs, [`site launch ${siteId}`]);
    assert.equal(fs.existsSync(openLogFile), false);

    // ENOENT on firefoxpwa falls back to xdg-open
    const calls = [];
    const mockSpawn = (command, args) => {
      calls.push({ command, args });
      const child = new EventEmitter();
      child.unref = () => {};
      process.nextTick(() => {
        if (command === 'firefoxpwa') {
          const err = new Error('not found');
          err.code = 'ENOENT';
          child.emit('error', err);
        } else {
          child.emit('spawn');
        }
      });
      return child;
    };

    await spawnBrowserOpen('https://web.whatsapp.com/send?phone=5511999999999', {
      env,
      spawnImpl: mockSpawn,
    });
    assert.deepEqual(calls, [
      {
        command: 'firefoxpwa',
        args: ['site', 'launch', siteId, '--url', 'https://web.whatsapp.com/send?phone=5511999999999'],
      },
      {
        command: 'xdg-open',
        args: ['https://web.whatsapp.com/send?phone=5511999999999'],
      },
    ]);
    assert.equal(notifyServer.notifications.length, 0);
  });
});
