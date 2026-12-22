import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  MAX_CHATS,
  PHONEBOX_BASE_URL,
  PUSH_KEY,
  getPaths,
  loadQuickReplies,
} from './config.mjs';
import { isValidE164Phone } from './codec.mjs';
import {
  findChatByJid,
  loadState,
  saveState,
  upsertChat,
} from './state.mjs';

export const MAX_PUSH_BYTES = 64 * 1024;
export const BASE_BACKOFF_MS = 2_000;
export const MAX_BACKOFF_MS = 60_000;
export const DEFAULT_PUSH_TIMEOUT_MS = 5_000;

const DEFAULT_DISCONNECT_REASON = Object.freeze({
  loggedOut: 401,
});

const UNWRAP_KEYS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
];

function createNoopLogger() {
  const noop = () => {};
  const logger = {
    info: noop,
    warn: noop,
    error: noop,
    debug: noop,
    trace: noop,
    fatal: noop,
    child: () => logger,
  };
  return logger;
}

export function isSupportedChatJid(jid) {
  if (typeof jid !== 'string' || jid.length === 0) return false;
  if (jid === 'status@broadcast' || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) {
    return false;
  }
  return jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid') || jid.endsWith('@g.us');
}

export function extractPhoneFromJid(jid) {
  if (typeof jid !== 'string' || !jid.endsWith('@s.whatsapp.net')) {
    return null;
  }
  const userPart = jid.slice(0, -'@s.whatsapp.net'.length).split(':')[0];
  return isValidE164Phone(userPart) ? userPart : null;
}

export function extractMessageText(message) {
  let current = message;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth++) {
    let unwrapped = null;
    for (const key of UNWRAP_KEYS) {
      if (current[key]?.message) {
        unwrapped = current[key].message;
        break;
      }
    }
    if (!unwrapped) break;
    current = unwrapped;
  }

  if (!current || typeof current !== 'object') return null;

  let raw = null;
  if (typeof current.conversation === 'string') {
    raw = current.conversation;
  } else if (typeof current.extendedTextMessage?.text === 'string') {
    raw = current.extendedTextMessage.text;
  } else if (current.imageMessage) {
    raw = current.imageMessage.caption?.trim() || '[Imagem]';
  } else if (current.videoMessage) {
    raw = current.videoMessage.caption?.trim() || '[Vídeo]';
  } else if (current.audioMessage) {
    raw = '[Áudio]';
  } else if (current.documentMessage) {
    const caption = current.documentMessage.caption?.trim();
    const fileName = current.documentMessage.fileName?.trim();
    raw = caption || (fileName ? `[Documento: ${fileName}]` : '[Documento]');
  } else if (current.stickerMessage) {
    raw = '[Figurinha]';
  } else if (current.locationMessage || current.liveLocationMessage) {
    raw = '[Localização]';
  } else if (current.contactMessage || current.contactsArrayMessage) {
    raw = '[Contato]';
  } else if (current.pollCreationMessage || current.pollCreationMessageV3) {
    raw = '[Enquete]';
  }

  if (typeof raw !== 'string') return null;
  const normalized = raw.replace(/\s+/g, ' ').trim();
  return normalized.length > 0 ? normalized : null;
}

export function extractTimestampMs(messageTimestamp, now = Date.now) {
  let value = null;
  if (typeof messageTimestamp === 'number' && Number.isFinite(messageTimestamp)) {
    value = messageTimestamp;
  } else if (typeof messageTimestamp === 'string' && messageTimestamp.trim().length > 0) {
    const parsed = Number(messageTimestamp);
    if (Number.isFinite(parsed)) value = parsed;
  } else if (messageTimestamp && typeof messageTimestamp === 'object') {
    if (typeof messageTimestamp.toNumber === 'function') {
      const parsed = messageTimestamp.toNumber();
      if (Number.isFinite(parsed)) value = parsed;
    } else if (typeof messageTimestamp.low === 'number') {
      value = messageTimestamp.low >>> 0;
    }
  }

  if (value === null || value <= 0) {
    return now();
  }
  return value > 1e12 ? Math.trunc(value) : Math.trunc(value * 1000);
}

export function calculateBackoffMs(attempt, options = {}) {
  const baseDelayMs = options.baseDelayMs ?? BASE_BACKOFF_MS;
  const maxDelayMs = options.maxDelayMs ?? MAX_BACKOFF_MS;
  const random = options.random ?? Math.random;

  const safeAttempt = Number.isInteger(attempt) && attempt > 0 ? attempt : 0;
  const exp = Math.min(maxDelayMs, baseDelayMs * (2 ** Math.min(safeAttempt, 10)));
  const jitterRoll = Math.min(1, Math.max(0, Number(random()) || 0));
  const factor = 0.85 + jitterRoll * 0.15;
  return Math.min(maxDelayMs, Math.round(exp * factor));
}

export function getDisconnectStatusCode(lastDisconnect) {
  const code =
    lastDisconnect?.error?.output?.statusCode ??
    lastDisconnect?.error?.statusCode ??
    null;
  return typeof code === 'number' && Number.isFinite(code) ? code : null;
}

export function buildPushPayload({
  status,
  state,
  quickReplies,
  aiEnabled = false,
  updatedAt = Date.now(),
}) {
  const chats = Array.isArray(state?.chats) ? state.chats.slice(0, MAX_CHATS) : [];
  return {
    status,
    updatedAt,
    aiEnabled: Boolean(aiEnabled),
    quickReplies: Array.isArray(quickReplies) ? quickReplies : [],
    items: chats.map((chat) => ({
      chatId: chat.chatId,
      name: chat.name,
      lastMessage: chat.lastMessage,
      unread: chat.unread,
      timestamp: chat.updatedAt,
      isGroup: chat.isGroup,
      hasPhone: isValidE164Phone(chat.phone),
    })),
  };
}

export function serializePushPayload(payload, maxBytes = MAX_PUSH_BYTES) {
  const candidate = {
    ...payload,
    items: Array.isArray(payload.items) ? [...payload.items] : [],
  };

  let body = JSON.stringify(candidate);
  let payloadBytes = Buffer.byteLength(body, 'utf8');

  while (payloadBytes >= maxBytes && candidate.items.length > 0) {
    candidate.items.pop();
    body = JSON.stringify(candidate);
    payloadBytes = Buffer.byteLength(body, 'utf8');
  }

  return { body, payloadBytes, itemCount: candidate.items.length };
}

function ensurePrivateDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  fs.chmodSync(dirPath, 0o700);
}

function hardenCredsFile(authDir) {
  try {
    fs.chmodSync(path.join(authDir, 'creds.json'), 0o600);
  } catch {
    // Ignore if creds.json has not been created yet
  }
}

async function resolvePhone(msg, sock) {
  const remoteJid = msg?.key?.remoteJid;
  if (typeof remoteJid !== 'string' || remoteJid.endsWith('@g.us')) {
    return null;
  }

  const direct = extractPhoneFromJid(remoteJid);
  if (direct) return direct;

  const alt = extractPhoneFromJid(msg?.key?.remoteJidAlt);
  if (alt) return alt;

  if (
    remoteJid.endsWith('@lid') &&
    typeof sock?.signalRepository?.lidMapping?.getPNForLID === 'function'
  ) {
    try {
      const resolved = await sock.signalRepository.lidMapping.getPNForLID(remoteJid);
      if (typeof resolved === 'string') {
        const fromJid = extractPhoneFromJid(resolved);
        if (fromJid) return fromJid;
        const bare = resolved.split('@')[0].split(':')[0];
        if (isValidE164Phone(bare)) return bare;
      }
    } catch {
      return null;
    }
  }

  return null;
}

async function resolveGroupName(jid, existing, sock, groupNameCache) {
  const cached = groupNameCache.get(jid);
  if (cached) return cached;

  if (typeof sock?.groupMetadata === 'function') {
    try {
      const meta = await sock.groupMetadata(jid);
      const subject = typeof meta?.subject === 'string' ? meta.subject.trim() : '';
      if (subject.length > 0) {
        groupNameCache.set(jid, subject);
        return subject;
      }
    } catch {
      // Fall back to existing or generic group label
    }
  }

  if (existing?.name) return null;
  return 'Grupo';
}

export function createBridge(options = {}) {
  const env = options.env ?? process.env;
  const paths = getPaths(env);
  const phoneboxBaseUrl = (
    options.phoneboxBaseUrl ??
    env.PHONEBOX_BASE_URL ??
    PHONEBOX_BASE_URL
  ).replace(/\/+$/, '');
  const pushTimeoutMs = options.pushTimeoutMs ?? DEFAULT_PUSH_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const logger = options.logger ?? createNoopLogger();
  const baileysLogger = options.baileysLogger ?? createNoopLogger();
  const disconnectReason = options.disconnectReason ?? DEFAULT_DISCONNECT_REASON;
  const qrcodeTerminal = options.qrcodeTerminal ?? { generate: () => {} };
  const makeWASocket = options.makeWASocket;
  const useMultiFileAuthState = options.useMultiFileAuthState;
  const setTimeoutFn = options.setTimeoutFn ?? setTimeout;
  const clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;

  const state = loadState(env);
  const groupNameCache = new Map();

  let status = 'connecting';
  let reconnectAttempt = 0;
  let reconnectTimer = null;
  let stopped = false;
  let sock = null;

  function clearReconnectTimer() {
    if (reconnectTimer !== null) {
      clearTimeoutFn(reconnectTimer);
      reconnectTimer = null;
    }
  }

  async function pushState() {
    const quickReplies = loadQuickReplies(env);
    const payload = buildPushPayload({
      status,
      state,
      quickReplies,
      aiEnabled: false,
      updatedAt: now(),
    });
    const { body, payloadBytes, itemCount } = serializePushPayload(payload);
    const url = `${phoneboxBaseUrl}/api/push/${PUSH_KEY}`;
    const start = performance.now();

    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(pushTimeoutMs),
      });
      const latencyMs = Math.round((performance.now() - start) * 100) / 100;

      if (response.ok) {
        logger.info({
          event: 'push_ok',
          status,
          latencyMs,
          payloadBytes,
          itemCount,
        });
        return { ok: true, httpStatus: response.status, latencyMs, payloadBytes };
      }

      logger.warn({
        event: 'push_failed',
        status,
        httpStatus: response.status,
        latencyMs,
        payloadBytes,
      });
      return { ok: false, httpStatus: response.status, latencyMs, payloadBytes };
    } catch (err) {
      const latencyMs = Math.round((performance.now() - start) * 100) / 100;
      logger.warn({
        event: 'push_failed',
        status,
        httpStatus: null,
        latencyMs,
        payloadBytes,
        errorCode: err?.code || err?.name || 'FETCH_ERROR',
      });
      return { ok: false, httpStatus: null, latencyMs, payloadBytes };
    }
  }

  function scheduleReconnect() {
    if (stopped) return;
    const delayMs = calculateBackoffMs(reconnectAttempt, { random });
    reconnectAttempt += 1;
    clearReconnectTimer();
    reconnectTimer = setTimeoutFn(() => {
      reconnectTimer = null;
      connect().catch((err) => {
        logger.error({
          event: 'reconnect_error',
          status,
          errorCode: err?.code || err?.name || 'RECONNECT_ERROR',
        });
        scheduleReconnect();
      });
    }, delayMs);
    return delayMs;
  }

  async function handleConnectionUpdate(update) {
    if (stopped || !update || typeof update !== 'object') return;

    if (typeof update.qr === 'string' && update.qr.length > 0) {
      try {
        qrcodeTerminal.generate(update.qr, { small: true });
      } catch {
        // QR rendering failure should not crash the bridge
      }
      status = 'qr_required';
      logger.info({ event: 'qr_required', status });
      await pushState();
    }

    if (update.connection === 'open') {
      clearReconnectTimer();
      reconnectAttempt = 0;
      status = 'connected';
      logger.info({ event: 'connection_open', status });
      await pushState();
      return;
    }

    if (update.connection === 'close') {
      const statusCode = getDisconnectStatusCode(update.lastDisconnect);

      if (statusCode === disconnectReason.loggedOut) {
        clearReconnectTimer();
        status = 'logged_out';
        logger.warn({ event: 'logged_out', status, statusCode });
        await pushState();
        return;
      }

      status = 'reconnecting';
      const delayMs = scheduleReconnect();
      logger.warn({
        event: 'connection_close',
        status,
        statusCode,
        attempt: reconnectAttempt,
        delayMs,
      });
      await pushState();
    }
  }

  async function handleMessagesUpsert(event) {
    if (stopped || !event || event.type !== 'notify' || !Array.isArray(event.messages)) {
      return false;
    }

    let changed = false;

    for (const msg of event.messages) {
      const jid = msg?.key?.remoteJid;
      if (!isSupportedChatJid(jid)) continue;

      const text = extractMessageText(msg.message);
      if (!text) continue;

      const fromMe = Boolean(msg?.key?.fromMe);
      const existing = findChatByJid(state, jid);
      if (fromMe && !existing) continue;

      const isGroup = jid.endsWith('@g.us');
      const updatedAt = extractTimestampMs(msg.messageTimestamp, now);
      const phone = isGroup ? null : await resolvePhone(msg, sock);

      const pushName = typeof msg?.pushName === 'string' ? msg.pushName.trim() : '';

      let name;
      if (isGroup) {
        name = await resolveGroupName(jid, existing, sock, groupNameCache);
      } else if (!fromMe && pushName.length > 0) {
        name = pushName;
      } else if (existing?.name) {
        name = null;
      } else if (phone) {
        name = `+${phone}`;
      } else {
        name = 'Contato';
      }

      let lastMessage;
      if (fromMe) {
        lastMessage = `Você: ${text}`;
      } else if (isGroup && pushName.length > 0) {
        lastMessage = `${pushName}: ${text}`;
      } else {
        lastMessage = text;
      }

      const entry = upsertChat(state, {
        jid,
        phone,
        name,
        lastMessage,
        isGroup,
        unread: !fromMe,
        updatedAt,
      });

      changed = true;
      logger.info({
        event: 'message_upsert',
        chatId: entry.chatId,
        isGroup: entry.isGroup,
        fromMe,
      });
    }

    if (changed) {
      saveState(state, env);
      await pushState();
    }

    return changed;
  }

  async function connect() {
    if (stopped) return null;
    if (typeof makeWASocket !== 'function' || typeof useMultiFileAuthState !== 'function') {
      throw new Error('Bridge requires makeWASocket and useMultiFileAuthState');
    }

    clearReconnectTimer();
    ensurePrivateDir(paths.stateDir);
    ensurePrivateDir(paths.authDir);

    const { state: authState, saveCreds } = await useMultiFileAuthState(paths.authDir);
    hardenCredsFile(paths.authDir);

    const currentSock = makeWASocket({
      auth: authState,
      logger: baileysLogger,
    });
    sock = currentSock;

    currentSock.ev.on('creds.update', async () => {
      if (currentSock !== sock || stopped) return;
      try {
        await saveCreds();
        hardenCredsFile(paths.authDir);
      } catch (err) {
        logger.error({
          event: 'creds_save_error',
          status,
          errorCode: err?.code || err?.name || 'CREDS_SAVE_ERROR',
        });
      }
    });

    currentSock.ev.on('connection.update', (update) => {
      if (currentSock !== sock || stopped) return;
      handleConnectionUpdate(update).catch((err) => {
        logger.error({
          event: 'connection_update_error',
          status,
          errorCode: err?.code || err?.name || 'UPDATE_ERROR',
        });
      });
    });

    currentSock.ev.on('messages.upsert', (event) => {
      if (currentSock !== sock || stopped) return;
      handleMessagesUpsert(event).catch((err) => {
        logger.error({
          event: 'message_upsert_error',
          status,
          errorCode: err?.code || err?.name || 'UPSERT_ERROR',
        });
      });
    });

    return currentSock;
  }

  function stop() {
    stopped = true;
    clearReconnectTimer();
    try {
      if (typeof sock?.end === 'function') {
        sock.end();
      } else if (typeof sock?.ws?.close === 'function') {
        sock.ws.close();
      }
    } catch {
      // Ignore shutdown errors
    }
  }

  return {
    connect,
    stop,
    pushState,
    handleConnectionUpdate,
    handleMessagesUpsert,
    getState: () => state,
    getStatus: () => status,
    getSocket: () => sock,
    getPaths: () => paths,
  };
}

export async function loadDefaultDeps() {
  const [baileysMod, pinoMod, qrMod] = await Promise.all([
    import('@whiskeysockets/baileys'),
    import('pino'),
    import('qrcode-terminal'),
  ]);

  const makeWASocket = baileysMod.default ?? baileysMod.makeWASocket;
  const { DisconnectReason, useMultiFileAuthState } = baileysMod;
  const pino = pinoMod.default;
  const qrcodeTerminal = qrMod.default ?? qrMod;

  const logger = pino({ level: process.env.LOG_LEVEL || 'info' });
  const baileysLogger = pino({ level: 'silent' });

  return {
    makeWASocket,
    useMultiFileAuthState,
    disconnectReason: DisconnectReason,
    qrcodeTerminal,
    logger,
    baileysLogger,
  };
}

export async function startBridge(options = {}) {
  process.umask(0o077);
  const deps = await loadDefaultDeps();
  const bridge = createBridge({ ...deps, ...options });
  await bridge.connect();
  return bridge;
}

function isMainModule() {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  startBridge()
    .then((bridge) => {
      const shutdown = () => {
        bridge.stop();
        process.exit(0);
      };
      process.once('SIGINT', shutdown);
      process.once('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('Failed to start WhatsApp bridge:', err?.message || err);
      process.exit(1);
    });
}
