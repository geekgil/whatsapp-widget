---
title: 'Dispatcher bin/wpp-action.mjs (open E.164/LID e reply via socket)'
type: feature
ticket: 1
created: '2026-12-22'
status: built
baseline_revision: 'd6d1e8e2a055324d1485b762d9df756616ed14f1'
route: full
risk: medium
review: 'quick'
lenses_ran: ['quick']
review_loop_iteration: 0
context:
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
  - _bmad-output/research/phonebox-baileys-integracao.md
---

## Intent

**Traces:** E03-REQ-01, E03-REQ-02, E03-REQ-03, E03-REQ-04, INV-1, INV-2, INV-6, INV-8, OKR-2, OKR-3

**Problem:** O PhoneBox executa os shortcuts `abrir-wpp` (`chatId`) e `responder-wpp` (`chatId * 100 + replyId`) via `UseShellExecute = false`, mas ainda falta o executável CLI `bin/wpp-action.mjs` em Node.js ESM puro que valida argumentos, abre o WhatsApp Web com URL E.164 validada ou fallback seguro `@lid`/grupo via `spawn('xdg-open', ...)` sem shell, encaminha respostas ao Unix socket `bridge.sock` e notifica o PhoneBox (`/api/notify`) apenas em falhas (`OQ-3`).

**Approach:** Criar `bin/wpp-action.mjs` (zero dependências npm extras, reutilizando `src/config.mjs`, `src/codec.mjs` e `src/state.mjs`) com funções exportadas para teste e entrypoint CLI, `spawn('xdg-open', [url], { detached: true, stdio: 'ignore' })` aguardando confirmação de `spawn`, requisição `POST /reply` via `node:http` sobre `socketPath` com timeout, `POST /api/notify` silencioso apenas em erro e suíte `tests/action.test.mjs` testando subprocesso real com `xdg-open` stubado em `PATH` e Unix socket temporário.

## Boundaries & Constraints

**Always:**
- `INV-1`: Resolve chats strictly via `findChatById(loadState(env), chatId)`.
- `INV-2`: Talk to the bridge solely over `getPaths(env).socketPath` (`bridge.sock`), never TCP `8766`.
- `INV-6`: Validate target URL via `buildWhatsAppUrl(chat.phone)` (`https://web.whatsapp.com/send?phone=<digits>` or `https://web.whatsapp.com/`) and never pass raw LIDs/JIDs.
- `INV-8`: Reject malformed, negative, non-integer, or out-of-range arguments with non-zero exit code and never invoke a shell (`exec`).
- `OQ-3`: Send `POST /api/notify` to `PHONEBOX_BASE_URL` only on action failures, swallowing network errors silently if PhoneBox is unreachable.

**Never:**
- Never log phone numbers, JIDs, contact names, or message previews to `stdout`/`stderr` or `/api/notify`.
- Never hit live `127.0.0.1:8765` during automated tests (`tests/action.test.mjs` isolates `PHONEBOX_BASE_URL`).

## Code Map

- `bin/wpp-action.mjs` -- Executable Node.js ESM CLI (`open <chatId>` and `reply <encoded>`), strict integer parser, `xdg-open` detached spawner, Unix socket `/reply` client, and failure-only `/api/notify` helper.
- `tests/action.test.mjs` -- Subprocess and integration tests with stub `xdg-open` in `PATH`, temporary `XDG_*` state/socket, and mock PhoneBox `/api/notify` server covering `E03-REQ-01`..`E03-REQ-04`.

## Tasks & Acceptance

**Execution:**
- [x] `bin/wpp-action.mjs` -- Implement `parseStrictPositiveInt`, `spawnBrowserOpen`, `postReplyToSocket`, `notifyFailure`, `runAction`, and CLI entrypoint (`chmod +x`).
- [x] `tests/action.test.mjs` -- Test `open` with E.164 phone, `open` fallback with `@lid`/group without phone, `reply` over Unix socket, negative CLI failures without PII, and failure-only `/api/notify`.
- [x] Run `npm test` and verify exit codes and security invariants.

**Acceptance Criteria:**
- E03-REQ-01: WHEN `wpp-action.mjs open <chatId>` runs for an existing chat with valid E.164 phone, it shall spawn `xdg-open` with `https://web.whatsapp.com/send?phone=<phone>` and exit `0`.
- E03-REQ-02: IF `wpp-action.mjs open <chatId>` finds a chat without valid E.164 phone, THEN it shall spawn `xdg-open` with `https://web.whatsapp.com/` and exit `0`.
- E03-REQ-03 (OKR-2): WHEN `wpp-action.mjs reply <encoded>` runs, it shall decode `chatId`/`replyId` and send `POST /reply` over `bridge.sock` with timeout, exiting `0` on HTTP `200`.
- E03-REQ-04: IF arguments are invalid, `chatId` is missing, or the socket is unreachable/rejects, THEN `wpp-action.mjs` shall exit non-zero, log concisely without PII, and attempt `POST /api/notify` silently.

## Implementation Notes

- CLI `bin/wpp-action.mjs` implementada em Node.js ESM puro sem dependências extras, reutilizando `config`, `codec` e `state`, com abertura destacada (`xdg-open` sem shell), IPC via `bridge.sock` e `POST /api/notify` restrito a falhas (`OQ-3`).

## Review Triage Log

### Pass 1 (`quick`) — verdicts: 0 high, 1 medium, 1 low
- `tests/action.test.mjs` (`spawnSync` event-loop deadlock with in-process mock servers) | verdict: `medium` | route: `patch` | evidence: Switched CLI test helper from `spawnSync` to async `spawn` so the parent test process's HTTP mock servers respond immediately without blocking.
- `bin/wpp-action.mjs` (`notifyFailure` env forwarding) | verdict: `low` | route: `patch` | evidence: Explicitly forwarded `{ ...options, env }` to every `notifyFailure` call for deterministic env isolation.

## Verification

**Automated:**
- `npm test` (42 passing tests across 9 suites).
