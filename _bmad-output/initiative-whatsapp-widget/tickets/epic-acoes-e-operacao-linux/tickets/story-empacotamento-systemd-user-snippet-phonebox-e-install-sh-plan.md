---
title: 'Empacotamento systemd --user, snippet PhoneBox e install.sh'
type: feature
ticket: 2
created: '2026-12-22'
status: built
baseline_revision: '26bd7d5bd3f98fa60cb6fe039deec7ff5178af3a'
route: full
risk: low
review: 'quick'
lenses_ran: ['quick']
review_loop_iteration: 0
context:
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
  - _bmad-output/research/phonebox-baileys-integracao.md
---

## Intent

**Traces:** E03-REQ-05, E03-REQ-06, E03-REQ-07, INV-2, INV-3, OKR-3

**Problem:** O dispatcher `bin/wpp-action.mjs` e a bridge `src/bridge.mjs` já existem, mas o projeto ainda não fornece os artefatos operacionais em `ops/` para configurar os shortcuts no PhoneBox sem armadilhas de `Config.Slug()`/`UseShellExecute = false` nem instalar a unit `systemd --user` resolvendo o binário `node` real (ex.: `nvm`) de forma idempotente e segura (`0700`).

**Approach:** Criar `ops/phonebox-shortcuts.json`, `ops/phonebox-wpp.service.tpl` e `ops/install.sh` idempotente (criando diretórios XDG `0700`, validando Node `>= 20`, renderizando `phonebox-wpp.service` com o caminho absoluto real de `node`, checando `xdg-open` + `DISPLAY`/`WAYLAND_DISPLAY` e imprimindo o snippet renderizado sem tocar em `~/.config/PhoneBox/config.json`), acompanhados por testes de sandbox em `tests/ops.test.mjs`.

## Boundaries & Constraints

**Always:**
- `INV-2`: Never reference or configure TCP port `8766` in any operational file.
- `INV-3`: Ensure `$XDG_STATE_HOME/phonebox-wpp`, `$XDG_STATE_HOME/phonebox-wpp/auth`, and `$XDG_CONFIG_HOME/phonebox-wpp` have mode `0700`.
- `E03-REQ-05`: Use hyphenated IDs (`abrir-wpp`, `responder-wpp`), separate `cmd` and `args`, numeric limits (`1..9999999` and `101..999999999`, `step: 1`), and unquoted `{value}`.
- `E03-REQ-06`: Resolve `command -v node` dynamically (never hardcode `/usr/bin/node`).
- `E03-REQ-07`: Keep `ops/install.sh` idempotent, warn when graphical variables (`DISPLAY`/`WAYLAND_DISPLAY`) or `xdg-open` are missing, and never modify `~/.config/PhoneBox/config.json`.

**Never:**
- Never run `systemctl --user enable --now` automatically inside `ops/install.sh` (first QR pairing must run interactively in terminal, and activation is `hitl: true`).
- Never mutate `~/.config/PhoneBox/config.json`.

## Code Map

- `ops/phonebox-shortcuts.json` -- Canonical PhoneBox `shortcuts` snippet with `abrir-wpp` and `responder-wpp`.
- `ops/phonebox-wpp.service.tpl` -- `systemd --user` unit template with `__NODE_BIN__`, `__REPO_DIR__`, `UMask=0077`, and optional `EnvironmentFile=-%E/phonebox-wpp/llm.env`.
- `ops/install.sh` -- Idempotent Bash installer resolving real `node` path, creating `0700` XDG dirs, writing `systemd/user/phonebox-wpp.service`, checking graphical session, and printing rendered instructions.
- `tests/ops.test.mjs` -- Automated validation of `ops/phonebox-shortcuts.json` and sandboxed executions of `ops/install.sh` (nvm-like Node resolution, idempotency, `0700` modes, graphical warnings, untouched `PhoneBox/config.json`).

## Tasks & Acceptance

**Execution:**
- [x] `ops/phonebox-shortcuts.json` -- Create PhoneBox shortcut definitions for `abrir-wpp` and `responder-wpp`.
- [x] `ops/phonebox-wpp.service.tpl` -- Create `systemd --user` service template with security hardening and optional `llm.env`.
- [x] `ops/install.sh` -- Implement idempotent installer (`chmod +x`) with dynamic `node` path resolution and graphical env checks.
- [x] `tests/ops.test.mjs` -- Test `E03-REQ-05`, `E03-REQ-06`, and `E03-REQ-07` in isolated temp XDG sandboxes.
- [x] Run `npm test` and review all `ops/` artifacts.

**Acceptance Criteria:**
- E03-REQ-05: `ops/phonebox-shortcuts.json` shall define `abrir-wpp` (`min: 1, max: 9999999`) and `responder-wpp` (`min: 101, max: 999999999`) with hyphenated IDs, separate `cmd`/`args`, and unquoted `{value}`.
- E03-REQ-06 (OKR-3): `ops/install.sh` shall render `phonebox-wpp.service` using the resolved absolute `node` binary path, never hardcoded `/usr/bin/node`.
- E03-REQ-07: WHEN `ops/install.sh` runs repeatedly, it shall ensure `0700` XDG folders, warn if graphical env vars are missing, and avoid overwriting `config.json`.

## Implementation Notes

- Artefatos operacionais `ops/phonebox-shortcuts.json`, `ops/phonebox-wpp.service.tpl` e `ops/install.sh` entregues e testados em sandbox isolado (`tests/ops.test.mjs`).

## Review Triage Log

### Pass 1 (`quick`) — verdicts: 0 high, 2 low
- `ops/install.sh` (`render_template` ESM mode & JSON string escaping) | verdict: `low` | route: `patch` | evidence: Switched `node -e` helper to `--input-type=module` and applied JSON string escaping when rendering `phonebox-shortcuts.json` so paths with quotes/backslashes always produce valid JSON.
- `ops/install.sh` (temp file cleanup trap) | verdict: `low` | route: `patch` | evidence: Extended `EXIT` trap to clean up both `TMP_UNIT` and `TMP_SHORTCUTS`.

## Verification

**Automated:**
- `npm test` (44 passing tests across 10 suites).

**Manual (`hitl: true`):**
- Run `./ops/install.sh`, pair QR once via `npm start`, paste rendered shortcuts into `~/.config/PhoneBox/config.json`, and run `systemctl --user daemon-reload && systemctl --user enable --now phonebox-wpp.service`.
