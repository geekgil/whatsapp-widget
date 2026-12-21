import {
  MAX_CHAT_ID,
  MAX_REPLY_ID,
  MIN_CHAT_ID,
  MIN_REPLY_ID,
} from './config.mjs';

const REPLY_MULTIPLIER = 100;
const MIN_ENCODED = MIN_CHAT_ID * REPLY_MULTIPLIER + MIN_REPLY_ID;
const MAX_ENCODED = MAX_CHAT_ID * REPLY_MULTIPLIER + MAX_REPLY_ID;
const E164_DIGITS_RE = /^[1-9][0-9]{7,14}$/;
const WHATSAPP_WEB_ORIGIN = 'https://web.whatsapp.com/';

export function isValidChatId(chatId) {
  return Number.isInteger(chatId) && chatId >= MIN_CHAT_ID && chatId <= MAX_CHAT_ID;
}

export function isValidReplyId(replyId) {
  return Number.isInteger(replyId) && replyId >= MIN_REPLY_ID && replyId <= MAX_REPLY_ID;
}

export function encodeReply(chatId, replyId) {
  if (!isValidChatId(chatId)) {
    throw new RangeError(`Invalid chatId: ${chatId} (expected integer ${MIN_CHAT_ID}..${MAX_CHAT_ID})`);
  }
  if (!isValidReplyId(replyId)) {
    throw new RangeError(`Invalid replyId: ${replyId} (expected integer ${MIN_REPLY_ID}..${MAX_REPLY_ID})`);
  }
  return chatId * REPLY_MULTIPLIER + replyId;
}

export function decodeReply(value) {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    return null;
  }
  if (value < MIN_ENCODED || value > MAX_ENCODED) {
    return null;
  }
  const replyId = value % REPLY_MULTIPLIER;
  const chatId = Math.floor(value / REPLY_MULTIPLIER);
  if (!isValidChatId(chatId) || !isValidReplyId(replyId)) {
    return null;
  }
  return { chatId, replyId };
}

export function isValidE164Phone(phone) {
  return typeof phone === 'string' && E164_DIGITS_RE.test(phone);
}

export function buildWhatsAppUrl(phone) {
  if (isValidE164Phone(phone)) {
    return `${WHATSAPP_WEB_ORIGIN}send?phone=${phone}`;
  }
  return WHATSAPP_WEB_ORIGIN;
}
