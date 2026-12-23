import {
  MAX_STYLE_EXAMPLES,
  MAX_STYLE_RULES,
  isEligibleStyleSample,
} from './style.mjs';

const ANDROID_LINE_RE =
  /^[\u200e\u200f\ufeff]*(\d{1,2}\/\d{1,2}\/\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s?[APMapm\.]{2,4})?)\s+-\s+([^:]+?):\s([\s\S]*)$/;

const IOS_LINE_RE =
  /^[\u200e\u200f\ufeff]*\[(\d{1,2}\/\d{1,2}\/\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s?[APMapm\.]{2,4})?)\]\s+([^:]+?):\s([\s\S]*)$/;

const SYSTEM_OR_MEDIA_PATTERNS = [
  /^<m[ií]dia oculta>$/i,
  /^<media omitted>$/i,
  /^(imagem|v[ií]deo|[aá]udio|figurinha|documento|contato|localiza[cç][aã]o)\s+ocult(o|a)$/i,
  /^(image|video|audio|sticker|document|gif)\s+omitted$/i,
  /^mensagem apagada$/i,
  /^voc[eê] apagou esta mensagem$/i,
  /^this message was deleted$/i,
  /^you deleted this message$/i,
  /^liga[cç][aã]o de (voz|v[ií]deo) perdida$/i,
  /^missed (voice|video) call$/i,
  /criptografia de ponta a ponta/i,
  /end-to-end encrypted/i,
];

const PT_BR_SLANG_TOKENS = new Set([
  'vc', 'vcs', 'tb', 'tbm', 'mto', 'mt', 'msm', 'agr', 'hj', 'pq', 'q', 'td', 'tdo',
  'blz', 'vlw', 'pfvr', 'pfv', 'vamo', 'vmo', 'to', 'ta', 'pra', 'pro', 'ne',
  'mano', 'cara', 'eae', 'flw', 'tmj', 'ss', 'nn', 'fds', 'dps', 'cmg', 'ctg',
  'qlq', 'ngm', 'nd', 'obg', 'obgd', 'abs', 'opa', 'eita', 'ué', 'ue', 'po',
  'pô', 'vei', 'véi', 'bora', 'fechou', 'suave', 'tranquilo', 'sucesso', 'show',
  'fala', 'salve', 'deboa', 'pd', 'pdc', 'slk', 'tlgd', 'pprt', 'sdds', 'qnd',
  'qnt', 'hrs', 'hr', 'min', 'msg', 'zap', 'wpp', 'kd', 'cadê', 'cade', 'aki',
  'aq', 'la', 'lá', 'aí', 'ai', 'ja', 'já', 'so', 'só', 'nao', 'n', 's',
]);

const DEFAULT_AVOID = [
  'Claro!',
  'Com certeza!',
  'Entendido.',
  'Perfeito!',
  'Fico à disposição',
  'Sem problemas!',
];

const URL_RE = /https?:\/\/\S+/gi;
const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2}\)?[\s.-]?)?\d{4,5}[\s.-]?\d{4}\b/g;

export function sanitizeText(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u200e\u200f\ufeff]/g, '')
    .replace(URL_RE, '')
    .replace(EMAIL_RE, '')
    .replace(PHONE_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isIgnoredWhatsAppMessage(text) {
  const cleaned = text.replace(/[\u200e\u200f\ufeff]/g, '').trim();
  if (!cleaned) return true;
  return SYSTEM_OR_MEDIA_PATTERNS.some((re) => re.test(cleaned));
}

export function parseWhatsAppExport(content) {
  if (typeof content !== 'string' || content.length === 0) return [];

  const lines = content.split(/\r?\n/);
  const messages = [];

  for (const line of lines) {
    const match = line.match(ANDROID_LINE_RE) || line.match(IOS_LINE_RE);
    if (match) {
      const [, date, time, rawAuthor, rawText] = match;
      const author = rawAuthor.replace(/[\u200e\u200f\ufeff]/g, '').trim();
      const text = rawText.trim();
      messages.push({ date, time, author, text });
    } else if (messages.length > 0 && line.trim().length > 0) {
      // Continuation line of a multi-line message (skip obvious system headers)
      if (/^[\u200e\u200f\ufeff]*\[?\d{1,2}\/\d{1,2}\/\d{2,4}/.test(line)) {
        continue;
      }
      messages[messages.length - 1].text += ` ${line.trim()}`;
    }
  }

  return messages.filter((msg) => !isIgnoredWhatsAppMessage(msg.text));
}

export function listAuthors(messages) {
  const counts = new Map();
  for (const msg of messages) {
    counts.set(msg.author, (counts.get(msg.author) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([author, count]) => ({ author, count }));
}

function matchesMe(author, meNames) {
  const norm = author.trim().toLowerCase();
  return meNames.some((candidate) => candidate.trim().toLowerCase() === norm);
}

export function extractUserCorpus(chatExports, meNames) {
  const normalizedMe = (Array.isArray(meNames) ? meNames : [meNames])
    .filter((name) => typeof name === 'string' && name.trim().length > 0);

  const userMessages = [];
  const pairs = [];

  for (const messages of chatExports) {
    for (let i = 0; i < messages.length; i++) {
      const current = messages[i];
      if (!matchesMe(current.author, normalizedMe)) continue;

      const reply = sanitizeText(current.text);
      if (!isEligibleStyleSample(reply)) continue;

      userMessages.push(reply);

      const prev = i > 0 ? messages[i - 1] : null;
      if (prev && !matchesMe(prev.author, normalizedMe)) {
        const incoming = sanitizeText(prev.text);
        if (isEligibleStyleSample(incoming)) {
          pairs.push({ incoming, reply });
        }
      }
    }
  }

  return { userMessages, pairs };
}

export function analyzeWritingStyle(userMessages) {
  const total = userMessages.length;
  if (total === 0) {
    return {
      totalMessages: 0,
      lowercaseStartRatio: 0,
      noTrailingPeriodRatio: 0,
      avgWords: 0,
      laughStyle: null,
      topAbbreviations: [],
    };
  }

  let lowercaseStarts = 0;
  let letterStarts = 0;
  let noTrailingPeriod = 0;
  let totalWords = 0;

  const abbrCounts = new Map();
  const laughCounts = { kkk: 0, haha: 0, rs: 0, emoji: 0 };

  for (const msg of userMessages) {
    const firstChar = Array.from(msg)[0] ?? '';
    if (/[a-záàâãéêíóôõúç]/i.test(firstChar)) {
      letterStarts++;
      if (firstChar === firstChar.toLowerCase()) {
        lowercaseStarts++;
      }
    }

    if (!/\.\s*$/.test(msg)) {
      noTrailingPeriod++;
    }

    const words = msg.split(/\s+/).filter(Boolean);
    totalWords += words.length;

    if (/k{3,}/i.test(msg)) laughCounts.kkk++;
    if (/(?:ha){2,}|(?:he){2,}/i.test(msg)) laughCounts.haha++;
    if (/\brs(?:rs)*\b/i.test(msg)) laughCounts.rs++;
    if (/[😂🤣😅😆]/.test(msg)) laughCounts.emoji++;

    for (const rawWord of words) {
      const token = rawWord.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      if (token && PT_BR_SLANG_TOKENS.has(token)) {
        abbrCounts.set(token, (abbrCounts.get(token) ?? 0) + 1);
      }
    }
  }

  const topAbbreviations = [...abbrCounts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14)
    .map(([token]) => token);

  const bestLaugh = Object.entries(laughCounts)
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  return {
    totalMessages: total,
    lowercaseStartRatio: letterStarts > 0 ? lowercaseStarts / letterStarts : 0,
    noTrailingPeriodRatio: noTrailingPeriod / total,
    avgWords: Math.round((totalWords / total) * 10) / 10,
    laughStyle: bestLaugh,
    topAbbreviations,
  };
}

function selectRepresentativeExamples(pairs, userMessages, maxExamples = 20) {
  const cap = Math.min(maxExamples, MAX_STYLE_EXAMPLES);
  const selected = [];
  const seenReplies = new Set();

  // Prefer diverse reply lengths from real incoming -> reply pairs
  const scoredPairs = pairs.map((pair, idx) => {
    const words = pair.reply.split(/\s+/).length;
    const sweetSpot = words >= 2 && words <= 12 ? 2 : 1;
    return { pair, idx, score: sweetSpot };
  });

  // Sample evenly across the timeline so we don't bias only to one conversation
  const step = scoredPairs.length > cap ? Math.max(1, Math.floor(scoredPairs.length / cap)) : 1;
  for (let i = 0; i < scoredPairs.length && selected.length < cap; i += step) {
    const { pair } = scoredPairs[i];
    const key = pair.reply.toLowerCase();
    if (seenReplies.has(key)) continue;
    seenReplies.add(key);
    selected.push(pair);
  }

  // Top up with remaining pairs if needed
  for (const { pair } of scoredPairs) {
    if (selected.length >= cap) break;
    const key = pair.reply.toLowerCase();
    if (seenReplies.has(key)) continue;
    seenReplies.add(key);
    selected.push(pair);
  }

  // Fallback to standalone user messages if there weren't enough pairs
  if (selected.length < Math.min(10, cap)) {
    const msgStep = userMessages.length > cap ? Math.max(1, Math.floor(userMessages.length / cap)) : 1;
    for (let i = 0; i < userMessages.length && selected.length < cap; i += msgStep) {
      const reply = userMessages[i];
      const key = reply.toLowerCase();
      if (seenReplies.has(key)) continue;
      seenReplies.add(key);
      selected.push(reply);
    }
  }

  return selected;
}

export function buildStyleProfileFromCorpus({ userMessages, pairs }, { maxExamples = 20 } = {}) {
  const stats = analyzeWritingStyle(userMessages);
  const rules = [];

  if (stats.lowercaseStartRatio >= 0.6) {
    rules.push('escrever quase sempre em minúsculas');
  }
  if (stats.noTrailingPeriodRatio >= 0.75) {
    rules.push('não usar ponto final em frases curtas');
  }
  if (stats.topAbbreviations.length > 0) {
    rules.push(`usar abreviações e expressões naturais como ${stats.topAbbreviations.join(', ')}`);
  }
  if (stats.avgWords > 0) {
    const targetMax = Math.max(6, Math.min(14, Math.round(stats.avgWords * 1.8)));
    rules.push(`manter respostas curtas (média de ~${Math.round(stats.avgWords)} palavras, raramente passando de ${targetMax})`);
  }
  if (stats.laughStyle === 'kkk') {
    rules.push('quando rir, usar "kkk" em vez de "haha" ou emojis exagerados');
  } else if (stats.laughStyle === 'haha') {
    rules.push('quando rir, usar "haha" de forma natural');
  } else if (stats.laughStyle === 'rs') {
    rules.push('quando rir, usar "rs" de forma discreta');
  }
  rules.push('evitar exclamação exagerada ou tom de atendimento');

  const isVeryInformal =
    stats.lowercaseStartRatio >= 0.5 || stats.topAbbreviations.length >= 4;

  const tone = isVeryInformal
    ? 'informal, direto e espontâneo em português brasileiro, como alguém respondendo rápido no WhatsApp'
    : 'natural, direto e descontraído em português brasileiro no WhatsApp';

  const examples = selectRepresentativeExamples(pairs, userMessages, maxExamples);

  return {
    stats,
    profile: {
      tone,
      rules: rules.slice(0, MAX_STYLE_RULES),
      avoid: [...DEFAULT_AVOID],
      examples,
    },
  };
}

export function mergeStyleProfiles(existing, generated) {
  if (!existing) return generated;

  const dedupeList = (a = [], b = [], limit = 20) => {
    const seen = new Set();
    const out = [];
    for (const item of [...a, ...b]) {
      const key = String(item).trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(item);
      if (out.length >= limit) break;
    }
    return out;
  };

  const existingExamples = Array.isArray(existing.examples) ? existing.examples : [];
  const generatedExamples = Array.isArray(generated.examples) ? generated.examples : [];
  const seenEx = new Set();
  const mergedExamples = [];
  for (const ex of [...existingExamples, ...generatedExamples]) {
    const reply = typeof ex === 'string' ? ex : ex?.reply;
    if (!reply) continue;
    const key = reply.trim().toLowerCase();
    if (seenEx.has(key)) continue;
    seenEx.add(key);
    mergedExamples.push(ex);
    if (mergedExamples.length >= MAX_STYLE_EXAMPLES) break;
  }

  return {
    tone: existing.tone || generated.tone,
    rules: dedupeList(existing.rules, generated.rules, MAX_STYLE_RULES),
    avoid: dedupeList(existing.avoid, generated.avoid, 20),
    examples: mergedExamples,
  };
}
