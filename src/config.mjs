import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const APP_NAME = 'phonebox-wpp';
export const MAX_CHATS = 15;
export const MAX_NAME_LEN = 64;
export const MAX_MSG_LEN = 140;
export const MIN_CHAT_ID = 1;
export const MAX_CHAT_ID = 9_999_999;
export const MIN_REPLY_ID = 1;
export const MAX_REPLY_ID = 99;
export const MAX_CUSTOM_REPLY_ID = 89;
export const CLEAR_ALL_REPLY_ID = 97;
export const DISMISS_REPLY_ID = 98;
export const PUSH_KEY = 'whatsapp_recentes';
export const PHONEBOX_BASE_URL = 'http://127.0.0.1:8765';

const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const WHATSAPP_WEB_PREFIX = 'https://web.whatsapp.com';

export const DEFAULT_QUICK_REPLIES = Object.freeze([
  Object.freeze({ id: 1, label: 'Já respondo', text: 'já te respondo' }),
  Object.freeze({ id: 2, label: 'Em reunião', text: 'to em reunião agr, já retorno' }),
  Object.freeze({ id: 3, label: 'Ok, fechou', text: 'ok, fechou' }),
  Object.freeze({ id: 4, label: 'Me liga', text: 'Me liga pfvr' }),
]);

function cloneDefaultQuickReplies() {
  return DEFAULT_QUICK_REPLIES.map((item) => ({ ...item }));
}

function nonEmptyEnv(env, key) {
  const value = env?.[key];
  if (typeof value !== 'string') return '';
  return value.trim();
}

export function getPaths(env = process.env) {
  const home = nonEmptyEnv(env, 'HOME') || os.homedir();
  const stateRoot = nonEmptyEnv(env, 'XDG_STATE_HOME') || path.join(home, '.local', 'state');
  const configRoot = nonEmptyEnv(env, 'XDG_CONFIG_HOME') || path.join(home, '.config');
  const runtimeRoot = nonEmptyEnv(env, 'XDG_RUNTIME_DIR');

  const stateDir = path.join(stateRoot, APP_NAME);
  const authDir = path.join(stateDir, 'auth');
  const stateFile = path.join(stateDir, 'state.json');
  const styleMemoryFile = path.join(stateDir, 'style-memory.json');

  const configDir = path.join(configRoot, APP_NAME);
  const repliesFile = path.join(configDir, 'replies.json');
  const styleFile = path.join(configDir, 'style.json');

  const runtimeDir = runtimeRoot ? path.join(runtimeRoot, APP_NAME) : stateDir;
  const socketPath = path.join(runtimeDir, 'bridge.sock');

  return {
    stateDir,
    authDir,
    stateFile,
    styleMemoryFile,
    configDir,
    repliesFile,
    styleFile,
    runtimeDir,
    socketPath,
  };
}

export function loadQuickReplies(env = process.env) {
  const { repliesFile } = getPaths(env);

  let raw;
  try {
    raw = fs.readFileSync(repliesFile, 'utf8');
  } catch {
    return cloneDefaultQuickReplies();
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return cloneDefaultQuickReplies();
  }

  if (!Array.isArray(parsed)) {
    return cloneDefaultQuickReplies();
  }

  const seenIds = new Set();
  const valid = [];

  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;

    const { id } = item;
    if (!Number.isInteger(id) || id < MIN_REPLY_ID || id > MAX_CUSTOM_REPLY_ID) continue;
    if (seenIds.has(id)) continue;

    if (typeof item.text !== 'string') continue;
    const text = item.text.trim();
    if (text.length === 0) continue;

    const rawLabel = typeof item.label === 'string' ? item.label.trim() : '';
    const label = rawLabel.length > 0 ? rawLabel : Array.from(text).slice(0, 24).join('');

    seenIds.add(id);
    valid.push({ id, label, text });
  }

  return valid.length > 0 ? valid : cloneDefaultQuickReplies();
}

export function resolveFirefoxPwaSite(env = process.env) {
  const home = nonEmptyEnv(env, 'HOME') || os.homedir();
  const dataRoot = nonEmptyEnv(env, 'XDG_DATA_HOME') || path.join(home, '.local', 'share');
  const configPath = path.join(dataRoot, 'firefoxpwa', 'config.json');

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch {
    return null;
  }

  for (const site of Object.values(parsed?.sites ?? {})) {
    if (!ULID_RE.test(site?.ulid) || !ULID_RE.test(site?.profile)) continue;
    const candidates = [site?.manifest?.scope, site?.manifest?.start_url, site?.config?.document_url];
    const matches = candidates.some(
      (u) => typeof u === 'string' && (u === WHATSAPP_WEB_PREFIX || u.startsWith(`${WHATSAPP_WEB_PREFIX}/`)),
    );
    if (!matches) continue;

    return {
      siteId: site.ulid,
      profileId: site.profile,
      profileDir: path.join(dataRoot, 'firefoxpwa', 'profiles', site.profile),
      scope:
        typeof site?.manifest?.scope === 'string' && site.manifest.scope.startsWith(WHATSAPP_WEB_PREFIX)
          ? site.manifest.scope
          : 'https://web.whatsapp.com/',
    };
  }

  return null;
}
