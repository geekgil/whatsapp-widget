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
  DEFAULT_LLM_TEMPERATURE,
  buildContextPrompt,
  generateReplySuggestions,
  getLlmConfig,
} from '../src/llm-suggest.mjs';
import {
  MAX_CHAT_STYLE_SAMPLES,
  MAX_GLOBAL_STYLE_SAMPLES,
  createEmptyStyleMemory,
  getStyleSamplesForChat,
  isEligibleStyleSample,
  loadStyleMemory,
  loadStyleProfile,
  recordUserMessage,
  saveStyleMemory,
} from '../src/style.mjs';

const tempDirs = [];

function createTempEnv(extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phonebox-wpp-style-test-'));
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

describe('src/style.mjs manual style profile (~/.config/phonebox-wpp/style.json)', () => {
  it('returns null when style.json is missing, empty, or invalid JSON', () => {
    const env = createTempEnv();
    assert.equal(loadStyleProfile(env), null);

    const { configDir, styleFile } = getPaths(env);
    fs.mkdirSync(configDir, { recursive: true });
    fs.writeFileSync(styleFile, '{not valid json', 'utf8');
    assert.equal(loadStyleProfile(env), null);

    fs.writeFileSync(styleFile, '{}', 'utf8');
    assert.equal(loadStyleProfile(env), null);
  });

  it('loads tone, rules, avoid, and string/pair examples with deduplication', () => {
    const env = createTempEnv();
    const { configDir, styleFile } = getPaths(env);
    fs.mkdirSync(configDir, { recursive: true });
    fs.writeFileSync(
      styleFile,
      JSON.stringify({
        tone: '  informal e direto  ',
        rules: ['minúsculas', 'MINÚSCULAS', 'usar vc e mto'],
        avoid: ['Claro!', 'Com certeza!'],
        examples: [
          'blz, vlw',
          { incoming: 'vamos hj?', reply: 'vamo sim, q hrs?' },
          { incoming: 'ignored without reply' },
        ],
      }),
      'utf8',
    );

    const profile = loadStyleProfile(env);
    assert.deepEqual(profile, {
      tone: 'informal e direto',
      rules: ['minúsculas', 'usar vc e mto'],
      avoid: ['Claro!', 'Com certeza!'],
      examples: [
        { incoming: '', reply: 'blz, vlw' },
        { incoming: 'vamos hj?', reply: 'vamo sim, q hrs?' },
      ],
    });
  });
});

describe('src/style.mjs persistent style-memory.json store', () => {
  it('filters ineligible samples and enforces per-chat and global ring buffers', () => {
    assert.equal(isEligibleStyleSample('a'), false);
    assert.equal(isEligibleStyleSample('https://example.com/foo'), false);
    assert.equal(isEligibleStyleSample('a'.repeat(161)), false);
    assert.equal(isEligibleStyleSample('blz vlw'), true);

    const memory = createEmptyStyleMemory();
    const jidA = '5511999990001@s.whatsapp.net';
    const jidB = '5511999990002@s.whatsapp.net';

    for (let i = 1; i <= 25; i++) {
      recordUserMessage(memory, { jid: jidA, text: `msg A ${i}`, timestamp: 1000 + i });
    }
    for (let i = 1; i <= 30; i++) {
      recordUserMessage(memory, { jid: jidB, text: `msg B ${i}`, timestamp: 2000 + i });
    }

    assert.equal(memory.byJid[jidA].length, MAX_CHAT_STYLE_SAMPLES);
    assert.equal(memory.byJid[jidA][0].text, 'msg A 11');
    assert.equal(memory.byJid[jidA].at(-1).text, 'msg A 25');
    assert.equal(memory.global.length, MAX_GLOBAL_STYLE_SAMPLES);

    const samples = getStyleSamplesForChat(memory, jidA, {
      maxChatSamples: 3,
      maxGlobalSamples: 3,
      excludeTexts: ['msg A 25'],
    });
    assert.deepEqual(samples.chatSamples, ['msg A 22', 'msg A 23', 'msg A 24']);
    assert.deepEqual(samples.globalSamples, ['msg B 28', 'msg B 29', 'msg B 30']);
  });

  it('persists atomically with 0700/0600 permissions and backs up corrupt files', () => {
    const env = createTempEnv();
    const memory = createEmptyStyleMemory();
    recordUserMessage(memory, {
      jid: '5511988887777@s.whatsapp.net',
      text: 'to indo agr msm',
      timestamp: 123456,
    });

    const filePath = saveStyleMemory(memory, env);
    const { stateDir } = getPaths(env);
    assert.equal(fs.statSync(stateDir).mode & 0o777, 0o700);
    assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);

    const loaded = loadStyleMemory(env);
    assert.equal(loaded.global.length, 1);
    assert.equal(loaded.global[0].text, 'to indo agr msm');

    fs.writeFileSync(filePath, 'corrupt-json', { mode: 0o600 });
    const recovered = loadStyleMemory(env);
    assert.deepEqual(recovered, createEmptyStyleMemory());
    const backups = fs.readdirSync(stateDir).filter((f) => f.includes('.corrupt.'));
    assert.equal(backups.length, 1);
    assert.equal(fs.statSync(path.join(stateDir, backups[0])).mode & 0o777, 0o600);
  });
});

describe('LLM prompt & bridge style integration', () => {
  it('injects style.json and per-chat/global samples into prompt and respects LLM_TEMPERATURE', async () => {
    const env = createTempEnv({
      LLM_PROVIDER: 'openai-compatible',
      LLM_BASE_URL: 'https://llm.example.test/v1',
      LLM_MODEL: 'fast-model',
      LLM_API_KEY: 'sk-test',
      LLM_TEMPERATURE: '0.85',
    });

    assert.equal(getLlmConfig(env).temperature, 0.85);
    assert.equal(getLlmConfig({ ...env, LLM_TEMPERATURE: '' }).temperature, DEFAULT_LLM_TEMPERATURE);

    const { configDir, styleFile } = getPaths(env);
    fs.mkdirSync(configDir, { recursive: true });
    fs.writeFileSync(
      styleFile,
      JSON.stringify({
        tone: 'super informal',
        rules: ['usar abreviações tipo vc e mto'],
        avoid: ['Claro!'],
        examples: [{ incoming: 'tudo bem?', reply: 'td certo e vc?' }],
      }),
      'utf8',
    );

    const captured = [];
    await generateReplySuggestions({
      chat: { chatId: 1, name: 'Ana', isGroup: false, lastMessage: 'chegou?' },
      messages: [{ fromMe: false, sender: 'Ana', text: 'chegou?' }],
      styleSamples: {
        chatSamples: ['to quase chegando', 'ja cheguei'],
        globalSamples: ['blz, fechou'],
      },
      env,
      fetchImpl: async (_url, init) => {
        captured.push(JSON.parse(init.body));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { content: '["cheguei agr","quase la","ja to entrando"]' } }],
          }),
        };
      },
    });

    assert.equal(captured.length, 1);
    assert.equal(captured[0].temperature, 0.85);
    const userPrompt = captured[0].messages[1].content;
    assert.match(userPrompt, /Estilo pessoal do usuário:/);
    assert.match(userPrompt, /Tom: super informal/);
    assert.match(userPrompt, /Evitar expressões\/vícios: Claro!/);
    assert.match(userPrompt, /"tudo bem\?" -> "td certo e vc\?"/);
    assert.match(userPrompt, /Como eu costumo responder nessa conversa:/);
    assert.match(userPrompt, /- to quase chegando/);
    assert.match(userPrompt, /Outras mensagens reais minhas/);
    assert.match(userPrompt, /- blz, fechou/);

    const promptWithoutStyle = buildContextPrompt(
      { chatId: 1, name: 'Ana', isGroup: false, lastMessage: 'oi' },
      [{ fromMe: false, sender: 'Ana', text: 'oi' }],
    );
    assert.doesNotMatch(promptWithoutStyle, /Estilo pessoal do usuário:/);
  });

  it('bridge records real fromMe messages into style-memory.json, passes them to suggestImpl, and ignores echoed AI replies', async () => {
    const env = createTempEnv({
      LLM_PROVIDER: 'gemini',
      LLM_MODEL: 'gemini-2.5-flash-lite',
      LLM_API_KEY: 'AIza-test',
    });

    const ev = new EventEmitter();
    const mockSock = {
      ev,
      end: () => {},
      sendMessage: async (jid, content) => ({ key: { remoteJid: jid, fromMe: true }, message: content }),
      groupMetadata: async () => ({ subject: 'Grupo' }),
      signalRepository: { lidMapping: { getPNForLID: async () => null } },
    };

    const suggestCalls = [];
    const bridge = createBridge({
      env,
      makeWASocket: () => mockSock,
      useMultiFileAuthState: async (authDir) => {
        fs.writeFileSync(path.join(authDir, 'creds.json'), '{}', { mode: 0o600 });
        return { state: { creds: {}, keys: {} }, saveCreds: async () => {} };
      },
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => 'ok' }),
      suggestImpl: async (args) => {
        suggestCalls.push(args);
        return ['blz msm', 'ja vejo agr', 'fechou vlw'];
      },
    });

    await bridge.connect();
    try {
      await bridge.handleConnectionUpdate({ connection: 'open' });

      // 1. User sends a real message to an untracked chat -> still recorded globally!
      await bridge.handleMessagesUpsert({
        type: 'notify',
        messages: [
          {
            key: { remoteJid: '5511900001111@s.whatsapp.net', fromMe: true },
            messageTimestamp: 1700000001,
            message: { conversation: 'vlw msm, tmj' },
          },
        ],
      });

      // 2. Inbound message + real user reply + new inbound message on chat 1
      const targetJid = '5511977776666@s.whatsapp.net';
      await bridge.handleMessagesUpsert({
        type: 'notify',
        messages: [
          {
            key: { remoteJid: targetJid, fromMe: false },
            pushName: 'Gui',
            messageTimestamp: 1700000010,
            message: { conversation: 'bora jogar hj?' },
          },
          {
            key: { remoteJid: targetJid, fromMe: true },
            messageTimestamp: 1700000020,
            message: { conversation: 'vamo sim, q hrs?' },
          },
          {
            key: { remoteJid: targetJid, fromMe: false },
            pushName: 'Gui',
            messageTimestamp: 1700000030,
            message: { conversation: 'umas 21h' },
          },
        ],
      });

      const { socketPath, styleMemoryFile } = getPaths(env);
      assert.equal(fs.existsSync(styleMemoryFile), true);
      assert.equal(fs.statSync(styleMemoryFile).mode & 0o777, 0o600);

      // 3. Trigger AI suggestions (replyId = 90)
      const resSuggest = await sendUnixReply(socketPath, { chatId: 1, replyId: 90 });
      assert.equal(resSuggest.statusCode, 200);
      assert.equal(suggestCalls.length, 1);
      // 'vamo sim, q hrs?' is already in the recent context, so it's deduplicated out of chatSamples;
      // 'vlw msm, tmj' comes through in globalSamples!
      assert.deepEqual(suggestCalls[0].styleSamples.chatSamples, []);
      assert.deepEqual(suggestCalls[0].styleSamples.globalSamples, ['vlw msm, tmj']);

      // 4. Send AI suggestion #1 ('blz msm') via replyId = 91 and simulate Baileys echo
      const resSend = await sendUnixReply(socketPath, { chatId: 1, replyId: 91 });
      assert.equal(resSend.statusCode, 200);

      await bridge.handleMessagesUpsert({
        type: 'notify',
        messages: [
          {
            key: { remoteJid: targetJid, fromMe: true },
            messageTimestamp: 1700000040,
            message: { conversation: 'blz msm' },
          },
        ],
      });

      const stored = loadStyleMemory(env);
      assert.equal(
        stored.global.some((item) => item.text === 'blz msm'),
        false,
        'AI-generated suggestion echo must not pollute style-memory.json',
      );
      assert.equal(
        stored.byJid[targetJid].some((item) => item.text === 'vamo sim, q hrs?'),
        true,
      );
    } finally {
      await bridge.stop();
    }
  });
});
