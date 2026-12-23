import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MAX_CHAT_ID, MAX_REPLY_ID, MIN_CHAT_ID, MIN_REPLY_ID } from '../src/config.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SHORTCUTS_PATH = path.join(REPO_ROOT, 'ops', 'phonebox-shortcuts.json');
const SERVICE_TPL_PATH = path.join(REPO_ROOT, 'ops', 'phonebox-wpp.service.tpl');
const INSTALL_SH_PATH = path.join(REPO_ROOT, 'ops', 'install.sh');

const tempDirs = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe('ops packaging, PhoneBox shortcuts snippet, and install.sh (Story 3.2)', () => {
  it('E03-REQ-05 & INV-2: defines abrir-wpp and responder-wpp with hyphenated IDs, separate cmd/args, exact bounds, unquoted {value}, and zero port 8766', () => {
    const rawShortcuts = fs.readFileSync(SHORTCUTS_PATH, 'utf8');
    const rawServiceTpl = fs.readFileSync(SERVICE_TPL_PATH, 'utf8');
    const rawInstallSh = fs.readFileSync(INSTALL_SH_PATH, 'utf8');

    assert.equal(rawShortcuts.includes('8766'), false);
    assert.equal(rawServiceTpl.includes('8766'), false);
    assert.equal(rawInstallSh.includes('8766'), false);

    const parsed = JSON.parse(rawShortcuts);
    assert.ok(Array.isArray(parsed.shortcuts));
    assert.equal(parsed.shortcuts.length, 2);

    const abrir = parsed.shortcuts.find((s) => s.id === 'abrir-wpp');
    const responder = parsed.shortcuts.find((s) => s.id === 'responder-wpp');
    assert.ok(abrir, 'abrir-wpp shortcut must exist');
    assert.ok(responder, 'responder-wpp shortcut must exist');

    assert.equal(abrir.cmd, '__NODE_BIN__');
    assert.equal(abrir.args, '__REPO_DIR__/bin/wpp-action.mjs open {value}');
    assert.equal(abrir.min, MIN_CHAT_ID);
    assert.equal(abrir.max, MAX_CHAT_ID);
    assert.equal(abrir.step, 1);

    assert.equal(responder.cmd, '__NODE_BIN__');
    assert.equal(responder.args, '__REPO_DIR__/bin/wpp-action.mjs reply {value}');
    assert.equal(responder.min, MIN_CHAT_ID * 100 + MIN_REPLY_ID);
    assert.equal(responder.max, MAX_CHAT_ID * 100 + MAX_REPLY_ID);
    assert.equal(responder.step, 1);

    // Ensure {value} is an isolated unquoted token (UseShellExecute = false)
    for (const sc of [abrir, responder]) {
      assert.equal(sc.args.includes('"{value}"'), false);
      assert.equal(sc.args.includes("'{value}'"), false);
      assert.equal(sc.args.split(' ').at(-1), '{value}');
    }
  });

  it('E03-REQ-06 & E03-REQ-07: resolves custom nvm-like node binary, enforces 0700 XDG dirs idempotently, warns when graphical env is missing, and never touches PhoneBox config.json', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phonebox-wpp-ops-test-'));
    tempDirs.push(root);

    const home = path.join(root, 'home');
    const stateHome = path.join(root, 'state');
    const configHome = path.join(root, 'config');
    const runtimeDir = path.join(root, 'runtime');
    const fakeNvmBin = path.join(root, '.nvm', 'versions', 'node', 'v24.99.0', 'bin');

    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(runtimeDir, { recursive: true });
    fs.mkdirSync(fakeNvmBin, { recursive: true });

    // Symlink real node binary at fake nvm path to prove dynamic command -v node resolution
    const customNodePath = path.join(fakeNvmBin, 'node');
    fs.symlinkSync(process.execPath, customNodePath);

    // Pre-create user's existing PhoneBox config.json to prove it is never altered
    const phoneboxConfigDir = path.join(configHome, 'PhoneBox');
    fs.mkdirSync(phoneboxConfigDir, { recursive: true });
    const phoneboxConfigFile = path.join(phoneboxConfigDir, 'config.json');
    const sentinelConfig = '{"sentinel":"DO_NOT_TOUCH","port":8765}\n';
    fs.writeFileSync(phoneboxConfigFile, sentinelConfig, 'utf8');

    const env = {
      HOME: home,
      XDG_STATE_HOME: stateHome,
      XDG_CONFIG_HOME: configHome,
      XDG_RUNTIME_DIR: runtimeDir,
      DISPLAY: '',
      WAYLAND_DISPLAY: '',
      PATH: `${fakeNvmBin}:/usr/bin:/bin`,
    };

    // First run
    const firstRun = spawnSync('bash', [INSTALL_SH_PATH], {
      env,
      encoding: 'utf8',
    });
    assert.equal(firstRun.status, 0, `stderr: ${firstRun.stderr}`);
    assert.match(firstRun.stderr, /DISPLAY e WAYLAND_DISPLAY/);

    const unitPath = path.join(configHome, 'systemd', 'user', 'phonebox-wpp.service');
    const firstUnitContent = fs.readFileSync(unitPath, 'utf8');
    assert.equal(firstUnitContent.includes(customNodePath), true);
    assert.equal(firstUnitContent.includes('/usr/bin/node'), false);
    assert.equal(firstUnitContent.includes(path.join(REPO_ROOT, 'src', 'bridge.mjs')), true);

    // Second run (idempotency check)
    const secondRun = spawnSync('bash', [INSTALL_SH_PATH], {
      env,
      encoding: 'utf8',
    });
    assert.equal(secondRun.status, 0, `stderr: ${secondRun.stderr}`);
    const secondUnitContent = fs.readFileSync(unitPath, 'utf8');
    assert.equal(secondUnitContent, firstUnitContent);

    // Verify 0700 permissions on XDG directories
    assert.equal(fs.statSync(path.join(stateHome, 'phonebox-wpp')).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(stateHome, 'phonebox-wpp', 'auth')).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(configHome, 'phonebox-wpp')).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(runtimeDir, 'phonebox-wpp')).mode & 0o777, 0o700);

    // Rendered shortcuts file in ~/.config/phonebox-wpp is 0600 and valid JSON
    const renderedShortcutsPath = path.join(configHome, 'phonebox-wpp', 'phonebox-shortcuts.json');
    assert.equal(fs.statSync(renderedShortcutsPath).mode & 0o777, 0o600);
    const renderedShortcuts = JSON.parse(fs.readFileSync(renderedShortcutsPath, 'utf8'));
    assert.equal(renderedShortcuts.shortcuts[0].cmd, customNodePath);

    // Existing PhoneBox/config.json is 100% untouched
    assert.equal(fs.readFileSync(phoneboxConfigFile, 'utf8'), sentinelConfig);
  });

  it('installs firefoxpwa boot hook and registers enabled-url-handlers idempotently when WhatsApp PWA exists', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phonebox-wpp-ops-ffpwa-'));
    tempDirs.push(root);

    const home = path.join(root, 'home');
    const stateHome = path.join(root, 'state');
    const configHome = path.join(root, 'config');
    const runtimeDir = path.join(root, 'runtime');
    const fakeBin = path.join(root, 'bin');
    const ffpwaLog = path.join(root, 'ffpwa.log');
    const siteId = '01M4XBAMJ8W4V33AD11TEKQGFY';
    const profileId = '01M4XBAM669F3EV0ZR2PNKEA93';
    const ffpwaRoot = path.join(home, '.local', 'share', 'firefoxpwa');
    const profileDir = path.join(ffpwaRoot, 'profiles', profileId);

    fs.mkdirSync(profileDir, { recursive: true });
    fs.mkdirSync(runtimeDir, { recursive: true });
    fs.mkdirSync(fakeBin, { recursive: true });

    fs.symlinkSync(process.execPath, path.join(fakeBin, 'node'));
    const ffpwaStub = path.join(fakeBin, 'firefoxpwa');
    fs.writeFileSync(ffpwaStub, `#!/bin/sh\nprintf '%s\\n' "$*" >> "${ffpwaLog}"\nexit 0\n`, {
      mode: 0o755,
    });
    fs.chmodSync(ffpwaStub, 0o755);

    fs.writeFileSync(
      path.join(ffpwaRoot, 'config.json'),
      JSON.stringify({
        sites: {
          [siteId]: {
            ulid: siteId,
            profile: profileId,
            config: { document_url: 'https://web.whatsapp.com/' },
            manifest: { scope: 'https://web.whatsapp.com/', start_url: 'https://web.whatsapp.com/' },
          },
        },
      }),
      'utf8',
    );

    const env = {
      HOME: home,
      XDG_STATE_HOME: stateHome,
      XDG_CONFIG_HOME: configHome,
      XDG_RUNTIME_DIR: runtimeDir,
      DISPLAY: ':1',
      WAYLAND_DISPLAY: 'wayland-1',
      PATH: `${fakeBin}:/usr/bin:/bin`,
    };

    const run1 = spawnSync('bash', [INSTALL_SH_PATH], { env, encoding: 'utf8' });
    assert.equal(run1.status, 0, `stderr: ${run1.stderr}`);
    assert.match(run1.stdout, /PWAsForFirefox/);

    const installedBoot = path.join(profileDir, 'chrome', 'user', 'boot.sys.mjs');
    const expectedBoot = fs.readFileSync(path.join(REPO_ROOT, 'ops', 'firefoxpwa-boot.sys.mjs'), 'utf8');
    assert.equal(fs.readFileSync(installedBoot, 'utf8'), expectedBoot);

    const expectedCmd = `site update ${siteId} --enabled-url-handlers https://web.whatsapp.com/ --no-manifest-updates --no-icon-updates`;
    assert.deepEqual(fs.readFileSync(ffpwaLog, 'utf8').trim().split('\n'), [expectedCmd]);

    const run2 = spawnSync('bash', [INSTALL_SH_PATH], { env, encoding: 'utf8' });
    assert.equal(run2.status, 0, `stderr: ${run2.stderr}`);
    assert.equal(fs.readFileSync(installedBoot, 'utf8'), expectedBoot);
    assert.deepEqual(fs.readFileSync(ffpwaLog, 'utf8').trim().split('\n'), [expectedCmd, expectedCmd]);
  });
});
