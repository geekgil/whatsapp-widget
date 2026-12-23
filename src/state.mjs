import fs from 'node:fs';
import {
  MAX_CHAT_ID,
  MAX_CHATS,
  MAX_MSG_LEN,
  MAX_NAME_LEN,
  getPaths,
} from './config.mjs';
import { isValidChatId } from './codec.mjs';

const STATE_VERSION = 1;

function truncate(value, maxLen) {
  if (value == null) return '';
  const str = String(value);
  const chars = Array.from(str);
  return chars.length <= maxLen ? str : chars.slice(0, maxLen).join('');
}

function normalizePhone(phone) {
  if (typeof phone !== 'string') return null;
  const trimmed = phone.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeUpdatedAt(updatedAt) {
  return typeof updatedAt === 'number' && Number.isFinite(updatedAt) ? updatedAt : Date.now();
}

export function createEmptyState() {
  return {
    version: STATE_VERSION,
    nextChatId: 1,
    chats: [],
  };
}

function isValidStateSchema(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (data.version !== STATE_VERSION) return false;
  if (!Number.isInteger(data.nextChatId) || data.nextChatId < 1 || data.nextChatId > MAX_CHAT_ID + 1) {
    return false;
  }
  if (!Array.isArray(data.chats) || data.chats.length > MAX_CHATS) return false;

  const seenChatIds = new Set();
  const seenJids = new Set();

  for (const chat of data.chats) {
    if (!chat || typeof chat !== 'object' || Array.isArray(chat)) return false;
    if (!isValidChatId(chat.chatId)) return false;
    if (chat.chatId >= data.nextChatId) return false;
    if (typeof chat.jid !== 'string' || chat.jid.length === 0) return false;
    if (seenChatIds.has(chat.chatId) || seenJids.has(chat.jid)) return false;
    if (chat.phone !== null && typeof chat.phone !== 'string') return false;
    if (typeof chat.name !== 'string') return false;
    if (typeof chat.lastMessage !== 'string') return false;
    if (typeof chat.isGroup !== 'boolean') return false;
    if (typeof chat.unread !== 'boolean') return false;
    if (typeof chat.updatedAt !== 'number' || !Number.isFinite(chat.updatedAt)) return false;
    seenChatIds.add(chat.chatId);
    seenJids.add(chat.jid);
  }

  return true;
}

function backupCorruptFile(stateFile) {
  const backupPath = `${stateFile}.corrupt.${Date.now()}`;
  try {
    fs.renameSync(stateFile, backupPath);
    fs.chmodSync(backupPath, 0o600);
  } catch {
    try {
      fs.copyFileSync(stateFile, backupPath);
      fs.chmodSync(backupPath, 0o600);
      fs.unlinkSync(stateFile);
    } catch {
      // Never crash startup on backup failure
    }
  }
}

export function loadState(env = process.env) {
  const { stateFile } = getPaths(env);

  let raw;
  try {
    raw = fs.readFileSync(stateFile, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return createEmptyState();
    }
    backupCorruptFile(stateFile);
    return createEmptyState();
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    backupCorruptFile(stateFile);
    return createEmptyState();
  }

  if (!isValidStateSchema(parsed)) {
    backupCorruptFile(stateFile);
    return createEmptyState();
  }

  return {
    version: STATE_VERSION,
    nextChatId: parsed.nextChatId,
    chats: parsed.chats,
  };
}

export function saveState(state, env = process.env) {
  const { stateDir, stateFile } = getPaths(env);

  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(stateDir, 0o700);

  const tmpFile = `${stateFile}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;

  try {
    const payload = `${JSON.stringify(state, null, 2)}\n`;
    fs.writeFileSync(tmpFile, payload, { encoding: 'utf8', mode: 0o600 });
    fs.chmodSync(tmpFile, 0o600);
    fs.renameSync(tmpFile, stateFile);
  } catch (err) {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // Ignore cleanup errors if temp file was never created
    }
    throw err;
  }

  return stateFile;
}

export function upsertChat(state, input) {
  if (!input || typeof input.jid !== 'string' || input.jid.length === 0) {
    throw new TypeError('upsertChat requires a non-empty jid string');
  }

  const { jid } = input;
  const isGroup = typeof input.isGroup === 'boolean' ? input.isGroup : jid.endsWith('@g.us');
  const existingIdx = state.chats.findIndex((chat) => chat.jid === jid);

  const nextPhone = normalizePhone(input.phone);
  const nextUpdatedAt = normalizeUpdatedAt(input.updatedAt);

  let entry;
  if (existingIdx !== -1) {
    const [existing] = state.chats.splice(existingIdx, 1);
    entry = {
      ...existing,
      jid,
      isGroup,
      phone: nextPhone ?? existing.phone,
      name:
        input.name == null || String(input.name).length === 0
          ? existing.name
          : truncate(input.name, MAX_NAME_LEN),
      lastMessage:
        input.lastMessage == null ? existing.lastMessage : truncate(input.lastMessage, MAX_MSG_LEN),
      unread: input.unread !== undefined ? Boolean(input.unread) : existing.unread,
      updatedAt: nextUpdatedAt,
    };
  } else {
    if (!isValidChatId(state.nextChatId)) {
      throw new RangeError(`nextChatId ${state.nextChatId} exceeds MAX_CHAT_ID (${MAX_CHAT_ID})`);
    }
    const chatId = state.nextChatId++;
    entry = {
      chatId,
      jid,
      phone: nextPhone,
      name: truncate(input.name ?? '', MAX_NAME_LEN),
      lastMessage: truncate(input.lastMessage ?? '', MAX_MSG_LEN),
      isGroup,
      unread: Boolean(input.unread),
      updatedAt: nextUpdatedAt,
    };
  }

  state.chats.unshift(entry);
  if (state.chats.length > MAX_CHATS) {
    state.chats.length = MAX_CHATS;
  }

  return entry;
}

export function findChatById(state, chatId) {
  if (!state || !Array.isArray(state.chats) || !isValidChatId(chatId)) {
    return null;
  }
  return state.chats.find((chat) => chat.chatId === chatId) ?? null;
}

export function findChatByJid(state, jid) {
  if (!state || !Array.isArray(state.chats) || typeof jid !== 'string' || jid.length === 0) {
    return null;
  }
  return state.chats.find((chat) => chat.jid === jid) ?? null;
}

export function removeChatById(state, chatId) {
  if (!state || !Array.isArray(state.chats) || !isValidChatId(chatId)) {
    return null;
  }
  const idx = state.chats.findIndex((chat) => chat.chatId === chatId);
  if (idx === -1) return null;
  const [removed] = state.chats.splice(idx, 1);
  return removed;
}

export function clearChats(state) {
  if (!state || !Array.isArray(state.chats)) {
    return 0;
  }
  const count = state.chats.length;
  state.chats.length = 0;
  return count;
}
