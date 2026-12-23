import fs from 'node:fs';
import { getPaths } from './config.mjs';

const STYLE_MEMORY_VERSION = 1;

export const MAX_STYLE_RULES = 15;
export const MAX_STYLE_AVOID = 20;
export const MAX_STYLE_EXAMPLES = 25;
export const MAX_STYLE_ITEM_LEN = 160;
export const MAX_STYLE_TONE_LEN = 240;

export const MIN_SAMPLE_LEN = 2;
export const MAX_SAMPLE_LEN = 160;
export const MAX_CHAT_STYLE_SAMPLES = 15;
export const MAX_GLOBAL_STYLE_SAMPLES = 40;
export const MAX_TRACKED_STYLE_CHATS = 100;

const URL_ONLY_RE = /^https?:\/\/\S+$/i;

function normalizeText(value, maxLen = MAX_STYLE_ITEM_LEN) {
  if (typeof value !== 'string') return '';
  const collapsed = value.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  const chars = Array.from(collapsed);
  return chars.length <= maxLen ? collapsed : chars.slice(0, maxLen).join('');
}

function normalizeStringList(items, maxItems, maxLen = MAX_STYLE_ITEM_LEN) {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const cleaned = normalizeText(item, maxLen);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeExamples(items) {
  if (!Array.isArray(items)) return [];
  const out = [];
  for (const item of items) {
    if (typeof item === 'string') {
      const reply = normalizeText(item, MAX_STYLE_ITEM_LEN);
      if (reply) out.push({ incoming: '', reply });
    } else if (item && typeof item === 'object' && !Array.isArray(item)) {
      const reply = normalizeText(item.reply ?? item.text ?? '', MAX_STYLE_ITEM_LEN);
      const incoming = normalizeText(item.incoming ?? item.context ?? '', MAX_STYLE_ITEM_LEN);
      if (reply) out.push({ incoming, reply });
    }
    if (out.length >= MAX_STYLE_EXAMPLES) break;
  }
  return out;
}

export function loadStyleProfile(env = process.env) {
  const { styleFile } = getPaths(env);

  let raw;
  try {
    raw = fs.readFileSync(styleFile, 'utf8');
  } catch {
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const tone = normalizeText(parsed.tone, MAX_STYLE_TONE_LEN);
  const rules = normalizeStringList(parsed.rules, MAX_STYLE_RULES);
  const avoid = normalizeStringList(parsed.avoid, MAX_STYLE_AVOID);
  const examples = normalizeExamples(parsed.examples);

  if (!tone && rules.length === 0 && avoid.length === 0 && examples.length === 0) {
    return null;
  }

  return { tone, rules, avoid, examples };
}

export function createEmptyStyleMemory() {
  return {
    version: STYLE_MEMORY_VERSION,
    global: [],
    byJid: {},
  };
}

function isValidSampleEntry(entry) {
  return (
    Boolean(entry) &&
    typeof entry === 'object' &&
    !Array.isArray(entry) &&
    typeof entry.text === 'string' &&
    entry.text.length > 0 &&
    typeof entry.ts === 'number' &&
    Number.isFinite(entry.ts)
  );
}

function isValidStyleMemory(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (data.version !== STYLE_MEMORY_VERSION) return false;
  if (!Array.isArray(data.global) || data.global.length > MAX_GLOBAL_STYLE_SAMPLES) return false;
  if (!data.global.every(isValidSampleEntry)) return false;
  if (!data.byJid || typeof data.byJid !== 'object' || Array.isArray(data.byJid)) return false;

  const jids = Object.keys(data.byJid);
  if (jids.length > MAX_TRACKED_STYLE_CHATS) return false;

  for (const jid of jids) {
    if (!jid) return false;
    const list = data.byJid[jid];
    if (!Array.isArray(list) || list.length > MAX_CHAT_STYLE_SAMPLES) return false;
    if (!list.every(isValidSampleEntry)) return false;
  }

  return true;
}

function backupCorruptFile(filePath) {
  const backupPath = `${filePath}.corrupt.${Date.now()}`;
  try {
    fs.renameSync(filePath, backupPath);
    fs.chmodSync(backupPath, 0o600);
  } catch {
    try {
      fs.copyFileSync(filePath, backupPath);
      fs.chmodSync(backupPath, 0o600);
      fs.unlinkSync(filePath);
    } catch {
      // Never crash startup on backup failure
    }
  }
}

export function loadStyleMemory(env = process.env) {
  const { styleMemoryFile } = getPaths(env);

  let raw;
  try {
    raw = fs.readFileSync(styleMemoryFile, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return createEmptyStyleMemory();
    }
    backupCorruptFile(styleMemoryFile);
    return createEmptyStyleMemory();
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    backupCorruptFile(styleMemoryFile);
    return createEmptyStyleMemory();
  }

  if (!isValidStyleMemory(parsed)) {
    backupCorruptFile(styleMemoryFile);
    return createEmptyStyleMemory();
  }

  return {
    version: STYLE_MEMORY_VERSION,
    global: parsed.global.map((item) => ({ text: item.text, ts: item.ts })),
    byJid: Object.fromEntries(
      Object.entries(parsed.byJid).map(([jid, list]) => [
        jid,
        list.map((item) => ({ text: item.text, ts: item.ts })),
      ]),
    ),
  };
}

export function saveStyleMemory(memory, env = process.env) {
  const { stateDir, styleMemoryFile } = getPaths(env);

  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(stateDir, 0o700);

  const tmpFile = `${styleMemoryFile}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;

  try {
    const payload = `${JSON.stringify(memory, null, 2)}\n`;
    fs.writeFileSync(tmpFile, payload, { encoding: 'utf8', mode: 0o600 });
    fs.chmodSync(tmpFile, 0o600);
    fs.renameSync(tmpFile, styleMemoryFile);
  } catch (err) {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // Ignore cleanup errors
    }
    throw err;
  }

  return styleMemoryFile;
}

function appendSample(list, text, ts, maxLen) {
  const normalizedKey = text.toLowerCase();
  const existingIdx = list.findIndex((item) => item.text.toLowerCase() === normalizedKey);
  if (existingIdx !== -1) {
    list.splice(existingIdx, 1);
  }
  list.push({ text, ts });
  if (list.length > maxLen) {
    list.splice(0, list.length - maxLen);
  }
}

function pruneTrackedChats(byJid) {
  const entries = Object.entries(byJid);
  if (entries.length <= MAX_TRACKED_STYLE_CHATS) return;

  entries.sort((a, b) => {
    const aLast = a[1][a[1].length - 1]?.ts ?? 0;
    const bLast = b[1][b[1].length - 1]?.ts ?? 0;
    return bLast - aLast;
  });

  const keep = new Set(entries.slice(0, MAX_TRACKED_STYLE_CHATS).map(([jid]) => jid));
  for (const jid of Object.keys(byJid)) {
    if (!keep.has(jid)) {
      delete byJid[jid];
    }
  }
}

export function isEligibleStyleSample(rawText) {
  if (typeof rawText !== 'string') return false;
  const collapsed = rawText.replace(/\s+/g, ' ').trim();
  const len = Array.from(collapsed).length;
  if (len < MIN_SAMPLE_LEN || len > MAX_SAMPLE_LEN) return false;
  if (URL_ONLY_RE.test(collapsed)) return false;
  return true;
}

export function recordUserMessage(memory, { jid, text, timestamp } = {}) {
  if (!memory || typeof memory !== 'object') return false;
  if (!isEligibleStyleSample(text)) return false;

  const cleaned = text.replace(/\s+/g, ' ').trim();
  const ts = typeof timestamp === 'number' && Number.isFinite(timestamp) ? timestamp : Date.now();

  if (!Array.isArray(memory.global)) memory.global = [];
  if (!memory.byJid || typeof memory.byJid !== 'object') memory.byJid = {};

  appendSample(memory.global, cleaned, ts, MAX_GLOBAL_STYLE_SAMPLES);

  if (typeof jid === 'string' && jid.length > 0) {
    if (!Array.isArray(memory.byJid[jid])) {
      memory.byJid[jid] = [];
    }
    appendSample(memory.byJid[jid], cleaned, ts, MAX_CHAT_STYLE_SAMPLES);
    pruneTrackedChats(memory.byJid);
  }

  return true;
}

export function getStyleSamplesForChat(
  memory,
  jid,
  { maxChatSamples = 8, maxGlobalSamples = 8, excludeTexts = [] } = {},
) {
  if (!memory || typeof memory !== 'object') {
    return { chatSamples: [], globalSamples: [] };
  }

  const excluded = new Set(
    (Array.isArray(excludeTexts) ? excludeTexts : [])
      .filter((t) => typeof t === 'string')
      .map((t) => t.replace(/\s+/g, ' ').trim().toLowerCase()),
  );

  const chatList = typeof jid === 'string' && Array.isArray(memory.byJid?.[jid])
    ? memory.byJid[jid]
    : [];

  const chatSamples = [];
  for (let i = chatList.length - 1; i >= 0 && chatSamples.length < maxChatSamples; i--) {
    const text = chatList[i]?.text;
    if (typeof text !== 'string') continue;
    const key = text.toLowerCase();
    if (excluded.has(key)) continue;
    excluded.add(key);
    chatSamples.unshift(text);
  }

  const globalList = Array.isArray(memory.global) ? memory.global : [];
  const globalSamples = [];
  for (let i = globalList.length - 1; i >= 0 && globalSamples.length < maxGlobalSamples; i--) {
    const text = globalList[i]?.text;
    if (typeof text !== 'string') continue;
    const key = text.toLowerCase();
    if (excluded.has(key)) continue;
    excluded.add(key);
    globalSamples.unshift(text);
  }

  return { chatSamples, globalSamples };
}
