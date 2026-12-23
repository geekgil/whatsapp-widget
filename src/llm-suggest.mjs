export const AI_SUGGEST_TRIGGER_ID = 90;
export const AI_SUGGEST_CHOICE_IDS = Object.freeze([91, 92, 93]);
export const MAX_SUGGESTION_LEN = 120;
export const SUGGESTION_COUNT = 3;
export const MAX_PROMPT_MESSAGES = 10;
export const DEFAULT_LLM_TIMEOUT_MS = 8_000;

const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

const SYSTEM_PROMPT = [
  'Você sugere respostas rápidas de WhatsApp em português brasileiro natural, direto e educado.',
  'Considere os metadados da conversa (se é grupo ou 1:1, nome do grupo/contato, autor da última mensagem e horário) e o histórico recente para manter o tom e o contexto exatos.',
  'Retorne EXCLUSIVAMENTE um array JSON válido com exatamente 3 strings curtas (máximo 120 caracteres cada).',
  'Não inclua markdown, explicações, numeração nem chaves extras: apenas ["opção 1", "opção 2", "opção 3"].',
].join(' ');

export class LlmSuggestError extends Error {
  constructor(message, code, httpStatus = null) {
    super(message);
    this.name = 'LlmSuggestError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

function trimEnv(env, key) {
  const raw = env?.[key];
  return typeof raw === 'string' ? raw.trim() : '';
}

function isLoopbackBaseUrl(rawUrl) {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '::1' ||
      parsed.hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

export function getLlmConfig(env = process.env) {
  const provider = trimEnv(env, 'LLM_PROVIDER').toLowerCase();
  const model = trimEnv(env, 'LLM_MODEL');
  const apiKey = trimEnv(env, 'LLM_API_KEY');
  const rawBaseUrl = trimEnv(env, 'LLM_BASE_URL');

  if (provider !== 'openai-compatible' && provider !== 'gemini') {
    return { enabled: false, provider: '', model: '', baseUrl: '', apiKey: '' };
  }

  if (!model) {
    return { enabled: false, provider, model: '', baseUrl: '', apiKey: '' };
  }

  const baseUrl = (
    rawBaseUrl ||
    (provider === 'gemini' ? DEFAULT_GEMINI_BASE_URL : DEFAULT_OPENAI_BASE_URL)
  ).replace(/\/+$/, '');

  const hasAuth =
    provider === 'gemini'
      ? apiKey.length > 0
      : apiKey.length > 0 || isLoopbackBaseUrl(baseUrl);

  if (!hasAuth) {
    return { enabled: false, provider, model: '', baseUrl: '', apiKey: '' };
  }

  return {
    enabled: true,
    provider,
    model,
    baseUrl,
    apiKey,
  };
}

export function isLlmEnabled(env = process.env) {
  return getLlmConfig(env).enabled;
}

function truncateCodePoints(value, maxLen = MAX_SUGGESTION_LEN) {
  const normalized = String(value).replace(/\s+/g, ' ').trim();
  const chars = Array.from(normalized);
  return chars.length <= maxLen ? normalized : chars.slice(0, maxLen).join('');
}

function stripJsonFences(rawText) {
  const trimmed = rawText.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

export function parseSuggestionList(rawText) {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    throw new LlmSuggestError('Empty LLM output', 'LLM_INVALID_OUTPUT');
  }

  let parsed;
  try {
    parsed = JSON.parse(stripJsonFences(rawText));
  } catch {
    throw new LlmSuggestError('Malformed JSON from LLM', 'LLM_INVALID_OUTPUT');
  }

  const candidateList = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.suggestions)
      ? parsed.suggestions
      : Array.isArray(parsed?.replies)
        ? parsed.replies
        : null;

  if (!Array.isArray(candidateList)) {
    throw new LlmSuggestError('Expected JSON array of suggestions', 'LLM_INVALID_OUTPUT');
  }

  const cleaned = [];
  for (const item of candidateList) {
    if (typeof item !== 'string') continue;
    const truncated = truncateCodePoints(item, MAX_SUGGESTION_LEN);
    if (truncated.length > 0) {
      cleaned.push(truncated);
    }
    if (cleaned.length === SUGGESTION_COUNT) break;
  }

  if (cleaned.length < SUGGESTION_COUNT) {
    throw new LlmSuggestError('LLM returned fewer than 3 valid suggestions', 'LLM_INVALID_OUTPUT');
  }

  return cleaned;
}

function formatPromptTime(ts) {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return '';
  try {
    return new Date(ts).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function buildContextPrompt(chat, messages = []) {
  const isGroup = Boolean(chat?.isGroup);
  const chatName =
    typeof chat?.name === 'string' && chat.name.trim().length > 0
      ? truncateCodePoints(chat.name, 64)
      : '';
  const recent = Array.isArray(messages) ? messages.slice(-MAX_PROMPT_MESSAGES) : [];
  const lines = [];
  let lastSender = '';
  let lastTs = typeof chat?.updatedAt === 'number' ? chat.updatedAt : null;

  for (const entry of recent) {
    if (!entry || typeof entry.text !== 'string' || !entry.text.trim()) continue;
    const senderName = entry.fromMe
      ? 'Eu'
      : (typeof entry.sender === 'string' && entry.sender.trim()) ||
        (!isGroup && chatName) ||
        'Contato';
    const timeStr = formatPromptTime(entry.timestamp);
    const prefix = timeStr ? `[${timeStr}] ${senderName}` : senderName;
    lines.push(`${prefix}: ${truncateCodePoints(entry.text, 240)}`);
    lastSender = senderName;
    if (typeof entry.timestamp === 'number' && Number.isFinite(entry.timestamp)) {
      lastTs = entry.timestamp;
    }
  }

  if (lines.length === 0 && typeof chat?.lastMessage === 'string' && chat.lastMessage.trim()) {
    lines.push(truncateCodePoints(chat.lastMessage, 240));
  }

  if (lines.length === 0) {
    throw new LlmSuggestError('No message context available for suggestion', 'LLM_NO_CONTEXT');
  }

  const metaLines = [
    `Tipo: ${isGroup ? 'Grupo' : 'Conversa direta 1:1'}`,
    chatName ? `${isGroup ? 'Nome do grupo' : 'Contato'}: ${chatName}` : null,
    lastSender ? `Autor da última mensagem: ${lastSender}` : null,
    formatPromptTime(lastTs) ? `Horário da última mensagem: ${formatPromptTime(lastTs)}` : null,
  ].filter(Boolean);

  return [
    'Metadados da conversa:',
    ...metaLines,
    '',
    `Histórico recente (até ${MAX_PROMPT_MESSAGES} mensagens, da mais antiga para a mais recente):`,
    ...lines,
    '',
    'Gere 3 respostas curtas e naturais para eu responder agora, em JSON ["...", "...", "..."].',
  ].join('\n');
}

export async function generateReplySuggestions({
  chat,
  messages = [],
  env = process.env,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_LLM_TIMEOUT_MS,
} = {}) {
  const config = getLlmConfig(env);
  if (!config.enabled) {
    throw new LlmSuggestError('LLM provider is not configured', 'LLM_DISABLED');
  }
  if (typeof fetchImpl !== 'function') {
    throw new LlmSuggestError('fetch implementation unavailable', 'LLM_FETCH_UNAVAILABLE');
  }

  const userPrompt = buildContextPrompt(chat, messages);

  let url;
  let headers;
  let requestBody;

  if (config.provider === 'openai-compatible') {
    url = config.baseUrl.endsWith('/chat/completions')
      ? config.baseUrl
      : `${config.baseUrl}/chat/completions`;
    headers = { 'content-type': 'application/json' };
    if (config.apiKey) {
      headers.authorization = `Bearer ${config.apiKey}`;
    }
    requestBody = {
      model: config.model,
      temperature: 0.4,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ],
    };
  } else {
    url = `${config.baseUrl}/models/${encodeURIComponent(config.model)}:generateContent`;
    headers = {
      'content-type': 'application/json',
      'x-goog-api-key': config.apiKey,
    };
    requestBody = {
      systemInstruction: {
        parts: [{ text: SYSTEM_PROMPT }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: userPrompt }],
        },
      ],
      generationConfig: {
        temperature: 0.4,
        responseMimeType: 'application/json',
      },
    };
  }

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    throw new LlmSuggestError(
      isTimeout ? 'LLM request timed out' : 'LLM network request failed',
      isTimeout ? 'LLM_TIMEOUT' : 'LLM_NETWORK_ERROR',
    );
  }

  if (!response?.ok) {
    throw new LlmSuggestError(
      'LLM upstream returned non-OK status',
      'LLM_HTTP_ERROR',
      response?.status ?? null,
    );
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new LlmSuggestError('LLM response was not valid JSON', 'LLM_INVALID_OUTPUT');
  }

  let rawContent = '';
  if (config.provider === 'openai-compatible') {
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content === 'string') {
      rawContent = content;
    } else if (Array.isArray(content)) {
      rawContent = content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
    }
  } else {
    const parts = data?.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) {
      rawContent = parts.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
    }
  }

  return parseSuggestionList(rawContent);
}
