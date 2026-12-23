import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { runImportCli } from '../bin/import-style.mjs';
import { getPaths } from '../src/config.mjs';
import { loadStyleMemory, loadStyleProfile } from '../src/style.mjs';
import {
  analyzeWritingStyle,
  buildStyleProfileFromCorpus,
  extractUserCorpus,
  listAuthors,
  parseWhatsAppExport,
  sanitizeText,
} from '../src/style-import.mjs';

const tempDirs = [];

function createTempEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phonebox-wpp-import-test-'));
  tempDirs.push(root);
  const home = path.join(root, 'home');
  fs.mkdirSync(home, { recursive: true });
  return {
    root,
    env: {
      HOME: home,
      XDG_STATE_HOME: path.join(root, 'state'),
      XDG_CONFIG_HOME: path.join(root, 'config'),
      XDG_RUNTIME_DIR: path.join(root, 'runtime'),
    },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

const SAMPLE_ANDROID_CHAT = [
  '12/10/2026 14:00 - As mensagens e chamadas são protegidas com criptografia de ponta a ponta.',
  '12/10/2026 14:01 - Gui: eae mano, vamo jogar hj?',
  '12/10/2026 14:02 - Gil: vamo sim, q hrs vc consegue?',
  '12/10/2026 14:03 - Gui: <Mídia oculta>',
  '12/10/2026 14:04 - Gui: umas 21h ta bom?',
  '12/10/2026 14:05 - Gil: blz, fechou entao kkk',
  '12/10/2026 14:06 - Gui: me manda o link',
  '12/10/2026 14:07 - Gil: https://example.com/sala',
  '12/10/2026 14:08 - Gui: valeu!',
  '12/10/2026 14:09 - Gil: vlw msm, to saindo agr mas ja volto',
].join('\n');

const SAMPLE_IOS_CHAT = [
  '[13/10/2026, 09:15:10] Ana: bom dia! vc viu o email?',
  '[13/10/2026, 09:16:02] Gil: vi sim, mto bom kkk',
  '[13/10/2026, 09:17:00] Ana: consegue revisar hj?',
  '[13/10/2026, 09:18:11] Gil: acho q sim, te aviso agr a tarde',
  '[13/10/2026, 09:18:20] Gil: se precisar liga no 11 98765-4321 ou gil@teste.com',
].join('\n');

describe('src/style-import.mjs WhatsApp export parser and style analyzer', () => {
  it('parses Android and iOS exports, ignores media/system lines, and sanitizes PII/URLs', () => {
    const androidMsgs = parseWhatsAppExport(SAMPLE_ANDROID_CHAT);
    const iosMsgs = parseWhatsAppExport(SAMPLE_IOS_CHAT);

    assert.equal(androidMsgs.length, 8);
    assert.equal(iosMsgs.length, 5);
    assert.equal(sanitizeText('olha https://foo.bar e liga 11 99999-8888 ou a@b.com'), 'olha e liga ou');

    const authors = listAuthors([...androidMsgs, ...iosMsgs]);
    assert.equal(authors[0].author, 'Gil');
  });

  it('extracts user corpus, incoming->reply pairs, and computes real style metrics', () => {
    const corpus = extractUserCorpus(
      [parseWhatsAppExport(SAMPLE_ANDROID_CHAT), parseWhatsAppExport(SAMPLE_IOS_CHAT)],
      ['Gil'],
    );

    // URL-only message is filtered out
    assert.equal(corpus.userMessages.includes('https://example.com/sala'), false);
    assert.equal(corpus.userMessages.length, 6);
    assert.equal(corpus.pairs.length, 5);
    assert.deepEqual(corpus.pairs[0], {
      incoming: 'eae mano, vamo jogar hj?',
      reply: 'vamo sim, q hrs vc consegue?',
    });

    const stats = analyzeWritingStyle(corpus.userMessages);
    assert.equal(stats.lowercaseStartRatio, 1);
    assert.equal(stats.noTrailingPeriodRatio, 1);
    assert.equal(stats.laughStyle, 'kkk');
    assert.ok(stats.topAbbreviations.includes('agr'));
    assert.ok(stats.topAbbreviations.includes('q'));

    const { profile } = buildStyleProfileFromCorpus(corpus);
    assert.ok(profile.rules.some((r) => r.includes('minúsculas')));
    assert.ok(profile.rules.some((r) => r.includes('ponto final')));
    assert.ok(profile.rules.some((r) => r.includes('kkk')));
    assert.ok(profile.examples.length >= 4);
  });
});

describe('bin/import-style.mjs CLI', () => {
  it('lists authors when --me is omitted and writes style.json + style-memory.json when --me is provided', () => {
    const { root, env } = createTempEnv();
    const chatsDir = path.join(root, 'exports');
    fs.mkdirSync(chatsDir, { recursive: true });
    fs.writeFileSync(path.join(chatsDir, 'chat1.txt'), SAMPLE_ANDROID_CHAT, 'utf8');
    fs.writeFileSync(path.join(chatsDir, 'chat2.txt'), SAMPLE_IOS_CHAT, 'utf8');

    // 1. Without --me -> lists authors
    const outAuthors = [];
    const codeAuthors = runImportCli([chatsDir], {
      env,
      stdout: (line) => outAuthors.push(line),
      stderr: () => {},
    });
    assert.equal(codeAuthors, 0);
    assert.match(outAuthors.join('\n'), /Gil \(\d+ msgs\)/);

    // 2. With --me and --dry-run -> writes nothing
    const outDry = [];
    const codeDry = runImportCli(['--me', 'Gil', '--dry-run', chatsDir], {
      env,
      stdout: (line) => outDry.push(line),
      stderr: () => {},
    });
    assert.equal(codeDry, 0);
    assert.match(outDry.join('\n'), /Preview de style\.json/);
    assert.equal(loadStyleProfile(env), null);

    // 3. With --me -> writes style.json (0600) and seeds style-memory.json (0600)
    const outWrite = [];
    const codeWrite = runImportCli(['--me', 'Gil', chatsDir], {
      env,
      stdout: (line) => outWrite.push(line),
      stderr: () => {},
    });
    assert.equal(codeWrite, 0);

    const { styleFile, styleMemoryFile } = getPaths(env);
    assert.equal(fs.statSync(styleFile).mode & 0o777, 0o600);
    assert.equal(fs.statSync(styleMemoryFile).mode & 0o777, 0o600);

    const profile = loadStyleProfile(env);
    assert.ok(profile);
    assert.ok(profile.examples.length >= 4);

    const memory = loadStyleMemory(env);
    assert.equal(memory.global.length, 6);
  });
});
