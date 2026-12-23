import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { createBridge } from '../src/bridge.mjs';
import { getPaths } from '../src/config.mjs';
import {
  MAX_PROMPT_MESSAGES,
  MAX_SUGGESTION_LEN,
  buildContextPrompt,
  generateReplySuggestions,
  isLlmEnabled,
} from '../src/llm-suggest.mjs';

const tempDirs = [];

function createTempLlmEnv(extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phonebox-wpp-llm-test-'));
  tempDirs.push(root);
  const home = path.join(root, 'home');
  fs.mkdirSync(home, { recursive: true });
  return {
    HOME: home,
    XDG_STATE_HOME: path.join(root, 'state'),
    XDG_CONFIG_HOME: path.join(root, 'config'),
    XDG_RUNTIME_DIR: path.join(root, 'runtime'),
    ...extra,
  };
}

function createLogSpy() {
  const entries = [];
  const rec = (level) => (obj) => entries.push({ level, ...obj });
  const logger = {
    info: rec('info'),
    warn: rec('warn'),
    error: rec('error'),
    debug: rec('debug'),
    trace: rec('trace'),
    fatal: rec('fatal'),
    child: () => logger,
  };
  return { logger, entries };
}

function createMockSocketFactory() {
  const sentMessages = [];
  function makeWASocket() {
    const ev = new EventEmitter();
    return {
      ev,
      end: () => {},
      sendMessage: async (jid, content) => {
        sentMessages.push({ jid, content });
        return { key: { remoteJid: jid, fromMe: true }, message: content };
      },
      groupMetadata: async () => ({ subject: 'Equipe' }),
      signalRepository: { lidMapping: { getPNForLID: async () => null } },
    };
  }
  return { makeWASocket, sentMessages };
}

function createMockAuthState() {
  return async (authDir) => {
    fs.writeFileSync(path.join(authDir, 'creds.json'), '{}', { mode: 0o600 });
    return { state: { creds: {}, keys: {} }, saveCreds: async () => {} };
  };
}

function sendUnixReply(socketPath, json) {
  const body = JSON.stringify(json);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath,
        path: '/reply',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body, 'utf8'),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode,
            body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
          });
        });
      },
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe('src/llm-suggest.mjs provider-agnostic adapter (E04-REQ-01, E04-REQ-05)', () => {
  it('E04-REQ-01: keeps aiEnabled=false when unconfigured and supports both openai-compatible and gemini native formats with <= 120-char truncation', async () => {
    assert.equal(isLlmEnabled({}), false);
    assert.equal(isLlmEnabled({ LLM_PROVIDER: 'gemini', LLM_MODEL: 'gemini-2.5-flash-lite' }), false);

    const longOption = `Opcao longa ${'A'.repeat(160)}`;
    const openAiCalls = [];
    const openAiEnv = {
      LLM_PROVIDER: 'openai-compatible',
      LLM_BASE_URL: 'https://llm.example.test/v1',
      LLM_MODEL: 'custom-fast-model',
      LLM_API_KEY: 'sk-super-secret-openai-key',
    };
    assert.equal(isLlmEnabled(openAiEnv), true);

    const openAiResult = await generateReplySuggestions({
      chat: { chatId: 1, isGroup: false, lastMessage: 'Vamos fechar hoje?' },
      messages: [{ fromMe: false, sender: 'João', text: 'Vamos fechar hoje?' }],
      env: openAiEnv,
      fetchImpl: async (url, init) => {
        openAiCalls.push({ url, init, body: JSON.parse(init.body) });
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                message: {
                  content: JSON.stringify(['Sim, bora!', 'Já reviso e te falo.', longOption]),
                },
              },
            ],
          }),
        };
      },
    });

    assert.equal(openAiCalls.length, 1);
    assert.equal(openAiCalls[0].url, 'https://llm.example.test/v1/chat/completions');
    assert.equal(openAiCalls[0].init.headers.authorization, 'Bearer sk-super-secret-openai-key');
    assert.equal(openAiCalls[0].body.model, 'custom-fast-model');
    assert.equal(openAiResult.length, 3);
    assert.equal(openAiResult[0], 'Sim, bora!');
    assert.equal(Array.from(openAiResult[2]).length, MAX_SUGGESTION_LEN);

    // Gemini native provider (header x-goog-api-key, never leaked in URL query string)
    const geminiCalls = [];
    const geminiEnv = {
      LLM_PROVIDER: 'gemini',
      LLM_MODEL: 'gemini-2.5-flash-lite',
      LLM_API_KEY: 'AIza-SUPER-SECRET-GEMINI-KEY',
    };
    assert.equal(isLlmEnabled(geminiEnv), true);

    const geminiResult = await generateReplySuggestions({
      chat: { chatId: 2, isGroup: true, lastMessage: 'Maria: Alguém leva o café?' },
      messages: [{ fromMe: false, sender: 'Maria', text: 'Alguém leva o café?' }],
      env: geminiEnv,
      fetchImpl: async (url, init) => {
        geminiCalls.push({ url, init, body: JSON.parse(init.body) });
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: '```json\n["Eu levo!", "Passo na padaria já", "' + longOption + '"]\n```',
                    },
                  ],
                },
              },
            ],
          }),
        };
      },
    });

    assert.equal(geminiCalls.length, 1);
    assert.equal(
      geminiCalls[0].url,
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent',
    );
    assert.equal(geminiCalls[0].url.includes('AIza-SUPER-SECRET-GEMINI-KEY'), false);
    assert.equal(geminiCalls[0].init.headers['x-goog-api-key'], 'AIza-SUPER-SECRET-GEMINI-KEY');
    assert.equal(geminiResult.length, 3);
    assert.equal(geminiResult[0], 'Eu levo!');
    assert.equal(Array.from(geminiResult[2]).length, MAX_SUGGESTION_LEN);
  });

  it('includes up to 10 recent messages and chat metadata (group/contact name, last sender, time) in prompt', () => {
    const messages = Array.from({ length: 12 }, (_, idx) => ({
      fromMe: idx % 3 === 0,
      sender: idx % 3 === 0 ? null : `Membro ${idx + 1}`,
      text: `Mensagem ${idx + 1}`,
      timestamp: 1_700_000_000_000 + idx * 60_000,
    }));

    const prompt = buildContextPrompt(
      {
        chatId: 5,
        isGroup: true,
        name: 'Projeto PhoneBox',
        lastMessage: 'Membro 12: Mensagem 12',
        updatedAt: 1_700_000_660_000,
      },
      messages,
    );

    assert.equal(MAX_PROMPT_MESSAGES, 10);
    assert.equal(prompt.includes('Tipo: Grupo'), true);
    assert.equal(prompt.includes('Nome do grupo: Projeto PhoneBox'), true);
    assert.equal(prompt.includes('Autor da última mensagem: Membro 12'), true);
    assert.equal(prompt.includes('Horário da última mensagem:'), true);
    assert.equal(prompt.includes('Mensagem 1\n'), false);
    assert.equal(prompt.includes('Mensagem 2\n'), false);
    assert.equal(prompt.includes('Mensagem 3'), true);
    assert.equal(prompt.includes('Mensagem 12'), true);
  });
});

describe('bridge replyId 90..93 on-demand generation, selection, invalidation, and error hygiene', () => {
  it('E04-REQ-02 & E04-REQ-03: generates 3 suggestions on replyId=90 without sending on WhatsApp, then sends chosen replyId=92 and clears aiSuggestions', async () => {
    const env = createTempLlmEnv({
      LLM_PROVIDER: 'gemini',
      LLM_MODEL: 'gemini-2.5-flash-lite',
      LLM_API_KEY: 'AIza-SECRET-DO-NOT-LOG',
    });
    const { logger, entries } = createLogSpy();
    const { makeWASocket, sentMessages } = createMockSocketFactory();
    const pushes = [];
    let llmFetchCount = 0;

    const bridge = createBridge({
      env,
      logger,
      makeWASocket,
      useMultiFileAuthState: createMockAuthState(),
      fetchImpl: async (url, init) => {
        if (url.includes('/api/push/')) {
          pushes.push(JSON.parse(init.body));
          return { ok: true, status: 200 };
        }
        llmFetchCount += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify([
                        'Opcao 1 curta',
                        'Opcao 2 escolhida',
                        'Opcao 3 final',
                      ]),
                    },
                  ],
                },
              },
            ],
          }),
        };
      },
    });

    await bridge.connect();
    await bridge.handleConnectionUpdate({ connection: 'open' });

    // Inbound message must NEVER trigger background LLM call (INV-8)
    await bridge.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '5511999991111@s.whatsapp.net', fromMe: false },
          pushName: 'João',
          message: { conversation: 'Consegue confirmar a call das 15h?' },
          messageTimestamp: 1_700_100_000,
        },
      ],
    });
    assert.equal(llmFetchCount, 0);
    assert.equal(pushes.at(-1).aiEnabled, true);
    assert.equal(pushes.at(-1).items[0].aiSuggestions, undefined);

    const { socketPath } = getPaths(env);

    // E04-REQ-02: Tap ✨ Sugerir -> replyId = 90
    const res90 = await sendUnixReply(socketPath, { chatId: 1, replyId: 90 });
    assert.equal(res90.statusCode, 200);
    assert.deepEqual(res90.body, { ok: true });
    assert.equal(llmFetchCount, 1);
    assert.equal(sentMessages.length, 0); // Zero WhatsApp message sent!
    assert.deepEqual(pushes.at(-1).items[0].aiSuggestions, [
      'Opcao 1 curta',
      'Opcao 2 escolhida',
      'Opcao 3 final',
    ]);

    // E04-REQ-03: Tap option 2 -> replyId = 92
    const res92 = await sendUnixReply(socketPath, { chatId: 1, replyId: 92 });
    assert.equal(res92.statusCode, 200);
    assert.deepEqual(res92.body, { ok: true });
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].jid, '5511999991111@s.whatsapp.net');
    assert.deepEqual(sentMessages[0].content, { text: 'Opcao 2 escolhida' });
    assert.equal(pushes.at(-1).items[0].aiSuggestions, undefined);
    assert.equal(pushes.at(-1).items[0].unread, false);
    assert.equal(pushes.at(-1).items[0].lastMessage, 'Você: Opcao 2 escolhida');

    // Re-tapping 92 after it was already consumed & cleared returns 404 NO_SUGGESTION
    const res92Again = await sendUnixReply(socketPath, { chatId: 1, replyId: 92 });
    assert.equal(res92Again.statusCode, 404);
    assert.deepEqual(res92Again.body, { ok: false, code: 'NO_SUGGESTION' });

    const logDump = JSON.stringify(entries);
    assert.equal(logDump.includes('AIza-SECRET-DO-NOT-LOG'), false);
    assert.equal(logDump.includes('Opcao 2 escolhida'), false);

    bridge.stop();
  });

  it('E04-REQ-04: invalidates aiSuggestions immediately when a new inbound message arrives on the chat and rejects replyId=92 with 404 NO_SUGGESTION', async () => {
    const env = createTempLlmEnv({
      LLM_PROVIDER: 'openai-compatible',
      LLM_MODEL: 'gpt-4.1-nano',
      LLM_API_KEY: 'sk-secret-race-key',
    });
    const { logger } = createLogSpy();
    const { makeWASocket, sentMessages } = createMockSocketFactory();
    const pushes = [];

    const bridge = createBridge({
      env,
      logger,
      makeWASocket,
      useMultiFileAuthState: createMockAuthState(),
      fetchImpl: async (url, init) => {
        if (url.includes('/api/push/')) {
          pushes.push(JSON.parse(init.body));
          return { ok: true, status: 200 };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { content: '["A", "B", "C"]' } }],
          }),
        };
      },
    });

    await bridge.connect();
    await bridge.handleConnectionUpdate({ connection: 'open' });

    await bridge.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '5511999992222@s.whatsapp.net', fromMe: false },
          pushName: 'Ana',
          message: { conversation: 'Posso te ligar?' },
          messageTimestamp: 1_700_200_000,
        },
      ],
    });

    const { socketPath } = getPaths(env);
    const genRes = await sendUnixReply(socketPath, { chatId: 1, replyId: 90 });
    assert.equal(genRes.statusCode, 200);
    assert.deepEqual(pushes.at(-1).items[0].aiSuggestions, ['A', 'B', 'C']);

    // New inbound message arrives on chatId=1 -> invalidates aiSuggestions immediately
    await bridge.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '5511999992222@s.whatsapp.net', fromMe: false },
          pushName: 'Ana',
          message: { conversation: 'Na verdade cancelaram a reunião!' },
          messageTimestamp: 1_700_200_010,
        },
      ],
    });
    assert.equal(pushes.at(-1).items[0].aiSuggestions, undefined);

    const staleSend = await sendUnixReply(socketPath, { chatId: 1, replyId: 92 });
    assert.equal(staleSend.statusCode, 404);
    assert.deepEqual(staleSend.body, { ok: false, code: 'NO_SUGGESTION' });
    assert.equal(sentMessages.length, 0);

    bridge.stop();
  });

  it('E04-REQ-04: rejects in-flight suggestion generation if a new message arrives within the same 1-second timestamp bucket', async () => {
    const env = createTempLlmEnv({
      LLM_PROVIDER: 'openai-compatible',
      LLM_MODEL: 'gpt-4.1-nano',
      LLM_API_KEY: 'sk-secret-inflight-key',
    });
    const { makeWASocket } = createMockSocketFactory();
    const pushes = [];
    let releaseLlm;
    const llmStarted = new Promise((resolve) => {
      releaseLlm = resolve;
    });
    let notifyLlmEntered;
    const llmEntered = new Promise((resolve) => {
      notifyLlmEntered = resolve;
    });

    const bridge = createBridge({
      env,
      makeWASocket,
      useMultiFileAuthState: createMockAuthState(),
      fetchImpl: async (url, init) => {
        if (url.includes('/api/push/')) {
          pushes.push(JSON.parse(init.body));
          return { ok: true, status: 200 };
        }
        notifyLlmEntered();
        await llmStarted;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { content: '["Stale 1", "Stale 2", "Stale 3"]' } }],
          }),
        };
      },
    });

    await bridge.connect();
    await bridge.handleConnectionUpdate({ connection: 'open' });

    await bridge.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '5511999994444@s.whatsapp.net', fromMe: false },
          pushName: 'Bia',
          message: { conversation: 'Msg 1' },
          messageTimestamp: 1_700_250_000,
        },
      ],
    });

    const { socketPath } = getPaths(env);
    const pendingGen = sendUnixReply(socketPath, { chatId: 1, replyId: 90 });
    await llmEntered;

    // Concurrent inbound message with the EXACT SAME 1-second messageTimestamp arrives mid-flight
    await bridge.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '5511999994444@s.whatsapp.net', fromMe: false },
          pushName: 'Bia',
          message: { conversation: 'Msg 2 no mesmo segundo' },
          messageTimestamp: 1_700_250_000,
        },
      ],
    });

    releaseLlm();
    const genRes = await pendingGen;
    assert.equal(genRes.statusCode, 409);
    assert.deepEqual(genRes.body, { ok: false, code: 'NO_SUGGESTION' });
    assert.equal(pushes.at(-1).items[0].aiSuggestions, undefined);

    bridge.stop();
  });

  it('E04-REQ-05: handles HTTP 500, malformed JSON, and timeout safely without crashing or leaking LLM_API_KEY or message text in logs', async () => {
    const secretKey = 'SECRET_API_KEY_NEVER_LEAK_999';
    const secretMessage = 'CONTEUDO_CONFIDENCIAL_DO_CHAT_777';
    const env = createTempLlmEnv({
      LLM_PROVIDER: 'openai-compatible',
      LLM_MODEL: 'test-model',
      LLM_API_KEY: secretKey,
    });
    const { logger, entries } = createLogSpy();
    const { makeWASocket, sentMessages } = createMockSocketFactory();
    let mode = 'http500';

    const bridge = createBridge({
      env,
      logger,
      makeWASocket,
      useMultiFileAuthState: createMockAuthState(),
      llmTimeoutMs: 60,
      fetchImpl: async (url, init) => {
        if (url.includes('/api/push/')) {
          return { ok: true, status: 200 };
        }
        if (mode === 'http500') {
          return { ok: false, status: 500, json: async () => ({ error: secretKey }) };
        }
        if (mode === 'badjson') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ choices: [{ message: { content: 'não é json válido' } }] }),
          };
        }
        // Simulate hang until AbortSignal.timeout fires
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const err = new Error('The operation was aborted due to timeout');
            err.name = 'TimeoutError';
            reject(err);
          });
        });
      },
    });

    await bridge.connect();
    await bridge.handleConnectionUpdate({ connection: 'open' });
    await bridge.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '5511999993333@s.whatsapp.net', fromMe: false },
          pushName: 'Pedro',
          message: { conversation: secretMessage },
          messageTimestamp: 1_700_300_000,
        },
      ],
    });

    const { socketPath } = getPaths(env);

    for (const currentMode of ['http500', 'badjson', 'timeout']) {
      mode = currentMode;
      const res = await sendUnixReply(socketPath, { chatId: 1, replyId: 90 });
      assert.equal(res.statusCode, 502);
      assert.deepEqual(res.body, { ok: false, code: 'LLM_FAILED' });
    }

    assert.equal(sentMessages.length, 0);
    const logDump = JSON.stringify(entries);
    assert.equal(logDump.includes(secretKey), false);
    assert.equal(logDump.includes(secretMessage), false);

    bridge.stop();
  });
});
