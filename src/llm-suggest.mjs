import { loadStyleProfile } from './style.mjs';

export const AI_SUGGEST_TRIGGER_ID = 90;
export const AI_SUGGEST_CHOICE_IDS = Object.freeze([91, 92, 93]);
export const MAX_SUGGESTION_LEN = 120;
export const SUGGESTION_COUNT = 3;
export const MAX_PROMPT_MESSAGES = 10;
export const DEFAULT_LLM_TIMEOUT_MS = 8_000;
export const DEFAULT_LLM_TEMPERATURE = 0.4;

const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

const SYSTEM_PROMPT = [
  'Você escreve sugestões de resposta rápida de WhatsApp em português brasileiro respondendo diretamente ao contexto e ao assunto exato da última mensagem da conversa.',
  'Use o perfil do usuário e as amostras reais APENAS como referência de estilo de escrita (abreviações, pontuação, tamanho e informalidade) — NUNCA copie assuntos ou fatos das amostras.',
  'Adapte o nível de informalidade ao tom da conversa atual e evite clichês de IA (nada de "Claro!", "Com certeza!", "Entendido.", "Fico à disposição" ou frases engessadas).',
  'Gere 3 opções curtas, distintas e diretamente coerentes com a conversa (máximo 120 caracteres cada).',
  'Retorne EXCLUSIVAMENTE um array JSON válido com exatamente 3 strings: ["opção 1", "opção 2", "opção 3"], sem markdown, explicações nem chaves extras.',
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

function parseTemperature(env) {
  const raw = trimEnv(env, 'LLM_TEMPERATURE');
  if (!raw) return DEFAULT_LLM_TEMPERATURE;
  const num = Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_LLM_TEMPERATURE;
  return Math.min(1.5, Math.max(0, num));
}

export function getLlmConfig(env = process.env) {
  const provider = trimEnv(env, 'LLM_PROVIDER').toLowerCase();
  const model = trimEnv(env, 'LLM_MODEL');
  const apiKey = trimEnv(env, 'LLM_API_KEY');
  const rawBaseUrl = trimEnv(env, 'LLM_BASE_URL');
  const temperature = parseTemperature(env);

  if (provider !== 'openai-compatible' && provider !== 'gemini') {
    return { enabled: false, provider: '', model: '', baseUrl: '', apiKey: '', temperature };
  }

  if (!model) {
    return { enabled: false, provider, model: '', baseUrl: '', apiKey: '', temperature };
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
    return { enabled: false, provider, model: '', baseUrl: '', apiKey: '', temperature };
  }

  return {
    enabled: true,
    provider,
    model,
    baseUrl,
    apiKey,
    temperature,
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

function buildStyleSection(styleProfile, styleSamples) {
  const sections = [];

  if (styleProfile && typeof styleProfile === 'object') {
    const profileLines = [];
    if (styleProfile.tone) {
      profileLines.push(`Tom: ${styleProfile.tone}`);
    }
    if (Array.isArray(styleProfile.rules) && styleProfile.rules.length > 0) {
      profileLines.push('Regras:');
      for (const rule of styleProfile.rules) {
        profileLines.push(`- ${rule}`);
      }
    }
    if (Array.isArray(styleProfile.avoid) && styleProfile.avoid.length > 0) {
      profileLines.push(`Evitar expressões/vícios: ${styleProfile.avoid.join(', ')}`);
    }
    if (Array.isArray(styleProfile.examples) && styleProfile.examples.length > 0) {
      profileLines.push('Exemplos do meu jeito de escrever:');
      for (const ex of styleProfile.examples) {
        if (ex.incoming) {
          profileLines.push(`- "${ex.incoming}" -> "${ex.reply}"`);
        } else {
          profileLines.push(`- "${ex.reply}"`);
        }
      }
    }
    if (profileLines.length > 0) {
      sections.push(['Estilo pessoal do usuário:', ...profileLines].join('\n'));
    }
  }

  const chatSamples = Array.isArray(styleSamples?.chatSamples) ? styleSamples.chatSamples : [];
  if (chatSamples.length > 0) {
    sections.push(
      [
        'Como eu costumo responder nessa conversa:',
        ...chatSamples.map((sample) => `- ${sample}`),
      ].join('\n'),
    );
  }

  const globalSamples = Array.isArray(styleSamples?.globalSamples) ? styleSamples.globalSamples : [];
  if (globalSamples.length > 0) {
    sections.push(
      [
        'Outras mensagens reais minhas (referência do meu vocabulário e abreviações):',
        ...globalSamples.map((sample) => `- ${sample}`),
      ].join('\n'),
    );
  }

  return sections.join('\n\n');
}

export function buildContextPrompt(chat, messages = [], { styleProfile = null, styleSamples = null } = {}) {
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

  const styleBlock = buildStyleSection(styleProfile, styleSamples);

  const parts = [
    'Metadados da conversa:',
    ...metaLines,
  ];

  if (styleBlock) {
    parts.push('', styleBlock);
  }

  parts.push(
    '',
    `Histórico recente (até ${MAX_PROMPT_MESSAGES} mensagens, da mais antiga para a mais recente):`,
    ...lines,
    '',
    'Gere 3 respostas curtas e naturais no meu estilo para eu responder agora, em JSON ["...", "...", "..."].',
  );

  return parts.join('\n');
}

export async function generateReplySuggestions({
  chat,
  messages = [],
  styleProfile,
  styleSamples = null,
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

  const resolvedStyleProfile = styleProfile === undefined ? loadStyleProfile(env) : styleProfile;
  const userPrompt = buildContextPrompt(chat, messages, {
    styleProfile: resolvedStyleProfile,
    styleSamples,
  });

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
      temperature: config.temperature,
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
        temperature: config.temperature,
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
