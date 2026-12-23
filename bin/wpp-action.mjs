#!/usr/bin/env node
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildWhatsAppUrl,
  decodeReply,
  isValidChatId,
} from '../src/codec.mjs';
import {
  PHONEBOX_BASE_URL,
  getPaths,
  resolveFirefoxPwaSite,
} from '../src/config.mjs';
import {
  findChatById,
  loadState,
} from '../src/state.mjs';

const STRICT_POSITIVE_INT_RE = /^[1-9][0-9]{0,11}$/;
const WHATSAPP_ORIGIN = 'https://web.whatsapp.com/';
const DEFAULT_REPLY_TIMEOUT_MS = 5_000;
const AI_SUGGEST_REPLY_TIMEOUT_MS = 10_000;
const NOTIFY_TIMEOUT_MS = 1_500;

const ERROR_MESSAGES = Object.freeze({
  NO_CHAT: 'Conversa não encontrada na fila recente do WhatsApp.',
  NO_SUGGESTION: 'Sugestão expirada (nova mensagem chegou). Gere novamente.',
  LLM_FAILED: 'Não foi possível gerar sugestões de IA agora.',
  BAD_REPLY: 'Opção de resposta rápida inválida.',
  DISCONNECTED: 'Bridge do WhatsApp desconectada.',
  SOCKET_UNREACHABLE: 'Serviço phonebox-wpp indisponível.',
  OPEN_FAILED: 'Não foi possível abrir o navegador (xdg-open).',
  BAD_REQUEST: 'Comando inválido recebido pelo WhatsApp Widget.',
});

export function parseStrictPositiveInt(raw) {
  if (typeof raw !== 'string' || !STRICT_POSITIVE_INT_RE.test(raw)) {
    return null;
  }
  const num = Number(raw);
  return Number.isSafeInteger(num) && num >= 1 ? num : null;
}

export async function notifyFailure(code, options = {}) {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') return;

  const baseUrl = (
    options.phoneboxBaseUrl ??
    env.PHONEBOX_BASE_URL ??
    PHONEBOX_BASE_URL
  ).replace(/\/+$/, '');
  const message = ERROR_MESSAGES[code] ?? ERROR_MESSAGES.BAD_REQUEST;

  try {
    await fetchImpl(`${baseUrl}/api/notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'WhatsApp Widget',
        message,
        body: message,
        level: 'error',
      }),
      signal: AbortSignal.timeout(options.notifyTimeoutMs ?? NOTIFY_TIMEOUT_MS),
    });
  } catch {
    // Silent fallback when PhoneBox Agent is unreachable (OQ-3)
  }
}

function spawnDetached(command, args, { spawnImpl, env }) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(command, args, {
      detached: true,
      stdio: 'ignore',
      env,
    });

    child.once('error', (err) => {
      reject(err);
    });

    child.once('spawn', () => {
      child.unref?.();
      resolve();
    });
  });
}

export async function spawnBrowserOpen(url, options = {}) {
  if (typeof url !== 'string' || !url.startsWith(WHATSAPP_ORIGIN)) {
    throw new Error('Refusing to open non-WhatsApp URL');
  }

  const spawnImpl = options.spawnImpl ?? spawn;
  const env = options.env ?? process.env;
  const pwa = options.pwaSite !== undefined ? options.pwaSite : resolveFirefoxPwaSite(env);

  if (pwa?.siteId) {
    const isDeepLink = url !== WHATSAPP_ORIGIN;
    const args = isDeepLink ? ['site', 'launch', pwa.siteId, '--url', url] : ['site', 'launch', pwa.siteId];
    try {
      await spawnDetached('firefoxpwa', args, { spawnImpl, env });
      return;
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }
  }

  return spawnDetached('xdg-open', [url], { spawnImpl, env });
}

export function postReplyToSocket(socketPath, payload, timeoutMs = DEFAULT_REPLY_TIMEOUT_MS) {
  const body = JSON.stringify(payload);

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
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          clearTimeout(timer);
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try {
            parsed = JSON.parse(raw);
          } catch {
            parsed = null;
          }
          resolve({ statusCode: res.statusCode ?? 500, body: parsed });
        });
      },
    );

    const timer = setTimeout(() => {
      const err = new Error('IPC socket timeout');
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    }, timeoutMs);
    timer.unref?.();

    req.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    req.write(body);
    req.end();
  });
}

export async function runAction(argv, options = {}) {
  const env = options.env ?? process.env;
  const stderr = options.stderr ?? process.stderr;
  const writeErr = (line) => {
    stderr.write(`${line}\n`);
  };

  if (!Array.isArray(argv) || argv.length !== 2) {
    writeErr('[wpp-action] error: expected <open|reply> <value>');
    return 1;
  }

  const [command, rawValue] = argv;

  if (command === 'open') {
    const chatId = parseStrictPositiveInt(rawValue);
    if (chatId === null || !isValidChatId(chatId)) {
      writeErr('[wpp-action] open failed: code=BAD_CHAT_ID');
      await notifyFailure('BAD_REQUEST', { ...options, env });
      return 1;
    }

    const state = loadState(env);
    const chat = findChatById(state, chatId);
    if (!chat) {
      writeErr(`[wpp-action] open failed: code=NO_CHAT chatId=${chatId}`);
      await notifyFailure('NO_CHAT', { ...options, env });
      return 1;
    }

    const targetUrl = buildWhatsAppUrl(chat.phone);
    try {
      await spawnBrowserOpen(targetUrl, { ...options, env });
      return 0;
    } catch (err) {
      const errCode = err?.code || 'SPAWN_ERROR';
      writeErr(`[wpp-action] open failed: code=OPEN_FAILED chatId=${chatId} reason=${errCode}`);
      await notifyFailure('OPEN_FAILED', { ...options, env });
      return 1;
    }
  }

  if (command === 'reply') {
    const encoded = parseStrictPositiveInt(rawValue);
    const decoded = encoded !== null ? decodeReply(encoded) : null;
    if (!decoded) {
      writeErr('[wpp-action] reply failed: code=BAD_ENCODED_VALUE');
      await notifyFailure('BAD_REPLY', { ...options, env });
      return 1;
    }

    const { chatId, replyId } = decoded;
    const { socketPath } = getPaths(env);
    const timeoutMs =
      options.socketTimeoutMs ??
      (replyId === 90 ? AI_SUGGEST_REPLY_TIMEOUT_MS : DEFAULT_REPLY_TIMEOUT_MS);

    let response;
    try {
      response = await postReplyToSocket(socketPath, { chatId, replyId }, timeoutMs);
    } catch (err) {
      const errCode = err?.code || 'IPC_ERROR';
      writeErr(
        `[wpp-action] reply failed: code=SOCKET_UNREACHABLE chatId=${chatId} replyId=${replyId} reason=${errCode}`,
      );
      await notifyFailure('SOCKET_UNREACHABLE', { ...options, env });
      return 1;
    }

    if (response.statusCode === 200 && response.body?.ok === true) {
      return 0;
    }

    const ipcCode =
      typeof response.body?.code === 'string' ? response.body.code : 'BAD_REQUEST';
    writeErr(
      `[wpp-action] reply failed: code=${ipcCode} httpStatus=${response.statusCode} chatId=${chatId} replyId=${replyId}`,
    );
    await notifyFailure(ipcCode, { ...options, env });
    return 1;
  }

  writeErr('[wpp-action] error: unknown subcommand (expected open or reply)');
  return 1;
}

function isMainModule() {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  runAction(process.argv.slice(2))
    .then((code) => {
      process.exit(code);
    })
    .catch((err) => {
      process.stderr.write(`[wpp-action] fatal: ${err?.code || 'UNEXPECTED_ERROR'}\n`);
      process.exit(1);
    });
}
