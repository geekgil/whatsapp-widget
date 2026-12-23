#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPaths } from '../src/config.mjs';
import {
  MAX_GLOBAL_STYLE_SAMPLES,
  loadStyleMemory,
  loadStyleProfile,
  recordUserMessage,
  saveStyleMemory,
} from '../src/style.mjs';
import {
  buildStyleProfileFromCorpus,
  extractUserCorpus,
  listAuthors,
  mergeStyleProfiles,
  parseWhatsAppExport,
} from '../src/style-import.mjs';

const USAGE = `Uso:
  node bin/import-style.mjs --me "Seu Nome" <chat1.txt> [chat2.txt | pasta/]

Opções:
  --me <nome>           Seu nome exatamente como aparece no export do WhatsApp (pode repetir)
  --dry-run             Mostra estatísticas e o style.json gerado sem salvar arquivos
  --merge               Mescla com ~/.config/phonebox-wpp/style.json existente
  --no-memory           Não alimenta ~/.local/state/phonebox-wpp/style-memory.json
  --max-examples <N>    Máximo de exemplos no style.json (padrão: 20, máx: 25)
  -h, --help            Exibe esta ajuda

Dica: se não souber qual nome aparece no export, rode sem --me para listar os autores.`;

function parseArgs(argv) {
  const opts = {
    me: [],
    files: [],
    dryRun: false,
    merge: false,
    seedMemory: true,
    maxExamples: 20,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--merge') {
      opts.merge = true;
    } else if (arg === '--no-memory') {
      opts.seedMemory = false;
    } else if (arg === '--me') {
      const value = argv[++i];
      if (!value) throw new Error('Faltou o valor após --me');
      opts.me.push(value);
    } else if (arg.startsWith('--me=')) {
      const value = arg.slice('--me='.length);
      if (!value) throw new Error('Faltou o valor em --me=');
      opts.me.push(value);
    } else if (arg === '--max-examples') {
      const num = Number(argv[++i]);
      if (!Number.isInteger(num) || num < 1 || num > 25) {
        throw new Error('--max-examples deve ser um inteiro entre 1 e 25');
      }
      opts.maxExamples = num;
    } else if (arg.startsWith('-')) {
      throw new Error(`Opção desconhecida: ${arg}`);
    } else {
      opts.files.push(arg);
    }
  }

  return opts;
}

function collectTxtFiles(inputPaths) {
  const resolved = [];
  for (const rawPath of inputPaths) {
    const stat = fs.statSync(rawPath);
    if (stat.isDirectory()) {
      const entries = fs.readdirSync(rawPath, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile() && entry.name.toLowerCase().endsWith('.txt')) {
          resolved.push(path.join(rawPath, entry.name));
        }
      }
    } else if (stat.isFile()) {
      resolved.push(rawPath);
    }
  }
  return resolved;
}

function writeStyleFileAtomic(styleFile, configDir, profile) {
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  const tmpFile = `${styleFile}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmpFile, `${JSON.stringify(profile, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.chmodSync(tmpFile, 0o600);
    fs.renameSync(tmpFile, styleFile);
  } catch (err) {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // Ignore cleanup errors
    }
    throw err;
  }
}

export function runImportCli(
  argv,
  {
    env = process.env,
    stdout = (msg) => process.stdout.write(`${msg}\n`),
    stderr = (msg) => process.stderr.write(`${msg}\n`),
  } = {},
) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    stderr(`Erro: ${err.message}\n\n${USAGE}`);
    return 1;
  }

  if (opts.help || opts.files.length === 0) {
    stdout(USAGE);
    return opts.help ? 0 : 1;
  }

  let txtFiles;
  try {
    txtFiles = collectTxtFiles(opts.files);
  } catch (err) {
    stderr(`Erro ao abrir arquivo/pasta: ${err.message}`);
    return 1;
  }

  if (txtFiles.length === 0) {
    stderr('Nenhum arquivo .txt encontrado nos caminhos informados.');
    return 1;
  }

  const parsedChats = txtFiles.map((filePath) =>
    parseWhatsAppExport(fs.readFileSync(filePath, 'utf8')),
  );
  const allMessages = parsedChats.flat();

  if (allMessages.length === 0) {
    stderr('Nenhuma mensagem válida encontrada nos arquivos informados.');
    return 1;
  }

  if (opts.me.length === 0) {
    const authors = listAuthors(allMessages).slice(0, 15);
    stdout('Autores encontrados nos exports:');
    for (const { author, count } of authors) {
      stdout(`  - ${author} (${count} msgs)`);
    }
    stdout('\nRode novamente passando --me "<seu nome>" com o nome exato acima.');
    return 0;
  }

  const corpus = extractUserCorpus(parsedChats, opts.me);
  if (corpus.userMessages.length === 0) {
    stderr(`Nenhuma mensagem elegível encontrada para: ${opts.me.join(', ')}`);
    return 1;
  }

  const { stats, profile: generatedProfile } = buildStyleProfileFromCorpus(corpus, {
    maxExamples: opts.maxExamples,
  });

  const finalProfile = opts.merge
    ? mergeStyleProfiles(loadStyleProfile(env), generatedProfile)
    : generatedProfile;

  stdout(
    `Analisados ${txtFiles.length} arquivo(s): ${stats.totalMessages} mensagens suas, ${corpus.pairs.length} pares contexto->resposta.`,
  );
  stdout(
    `Estilo detectado: ${Math.round(stats.lowercaseStartRatio * 100)}% minúsculas | ${Math.round(stats.noTrailingPeriodRatio * 100)}% sem ponto final | média ${stats.avgWords} palavras | abreviações: ${stats.topAbbreviations.join(', ') || '(nenhuma frequente)'}`,
  );

  if (opts.dryRun) {
    stdout('\n--- Preview de style.json (--dry-run) ---');
    stdout(JSON.stringify(finalProfile, null, 2));
    return 0;
  }

  const { configDir, styleFile, styleMemoryFile } = getPaths(env);
  writeStyleFileAtomic(styleFile, configDir, finalProfile);
  stdout(`Salvo perfil de estilo em: ${styleFile}`);

  if (opts.seedMemory) {
    const memory = loadStyleMemory(env);
    const msgs = corpus.userMessages;
    const step =
      msgs.length > MAX_GLOBAL_STYLE_SAMPLES
        ? Math.max(1, Math.floor(msgs.length / MAX_GLOBAL_STYLE_SAMPLES))
        : 1;
    let added = 0;
    const baseTs = Date.now() - MAX_GLOBAL_STYLE_SAMPLES * 1000;
    for (let i = 0; i < msgs.length && added < MAX_GLOBAL_STYLE_SAMPLES; i += step) {
      if (recordUserMessage(memory, { text: msgs[i], timestamp: baseTs + added * 1000 })) {
        added++;
      }
    }
    saveStyleMemory(memory, env);
    stdout(`Alimentadas ${added} amostras reais no pool global em: ${styleMemoryFile}`);
  }

  return 0;
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  process.exitCode = runImportCli(process.argv.slice(2));
}
