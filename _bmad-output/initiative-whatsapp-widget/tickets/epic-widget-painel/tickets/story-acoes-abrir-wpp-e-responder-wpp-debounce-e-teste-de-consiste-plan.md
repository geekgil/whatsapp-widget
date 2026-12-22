---
title: 'Ações abrir-wpp e responder-wpp, debounce e teste de consistência'
type: feature
ticket: 2
created: '2026-12-22'
status: built
baseline_revision: '6042e58f8aa5cef6c98e4ef9de238cf9167112eb'
route: full
risk: low
review: 'quick'
lenses_ran: ['quick']
review_loop_iteration: 0
context:
  - _bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
---

## Intent

**Traces:** E02-REQ-06, E02-REQ-07, E02-REQ-08, E02-REQ-09, INV-1, INV-4, INV-8, OKR-1, OKR-2, OKR-3

**Problem:** O fragmento `widget/widget_wpp.html` já renderiza conversas e estados de conexão sem XSS, mas os botões `.chat-open` e `.btn-reply` ainda não disparam `window.phonebox.run('abrir-wpp', chatId)` nem `window.phonebox.run('responder-wpp', chatId * 100 + replyId)` com trava visual de `1500 ms` contra duplo toque e bloqueio offline, nem existe o teste automatizado `tests/widget-consistency.test.mjs` que impede drift entre `src/config.mjs` e o HTML estático.

**Approach:** Conectar `addEventListener('click', ...)` com `chat.chatId` fechado em closure em `widget/widget_wpp.html`, aplicar debounce visual de `1500 ms` (`data-sending="1"`, `Enviando...`, `disabled`), desabilitar respostas quando `status !== 'connected'` preservando `abrir-wpp` habilitado quando `hasPhone === true`, e criar `tests/widget-consistency.test.mjs` validando higiene XSS, IDs hifenizados, paridade com `DEFAULT_QUICK_REPLIES` de `src/config.mjs` e comportamento interativo.

## Boundaries & Constraints

**Always:**
- `INV-1`: Encode actions strictly from `chat.chatId` closed in listener scope (`abrir-wpp` -> `chatId`, `responder-wpp` -> `chatId * 100 + replyId`), never positional array index.
- `INV-4`: Zero HTML parsing sinks or inline event attributes in `widget/widget_wpp.html`.
- `INV-8`: Trigger `responder-wpp` only on explicit button click while `status === 'connected'`.
- Keep `abrir-wpp` enabled when `status === 'connected'` or `chat.hasPhone === true`, and disable `.btn-reply` whenever `status !== 'connected'`.

**Never:**
- Never use underscore shortcut IDs (`abrir_wpp`, `responder_wpp`) or non-existent `phonebox:data` DOM events.
- Never render AI suggestion buttons (`90..93`) yet (owned by Story `4.2`).

## Code Map

- `widget/widget_wpp.html` -- Add `runShortcut` helper, `1500 ms` debounce timer lifecycle (`pendingTimers`), `.chat-open` click handler (`abrir-wpp`), `.btn-reply` click handler (`responder-wpp`), and offline button state gating.
- `tests/widget-consistency.test.mjs` -- Static hygiene + parity checks against `src/config.mjs` (`DEFAULT_QUICK_REPLIES`) and interactive tests for `E02-REQ-06`, `E02-REQ-07`, `E02-REQ-08`, and `E02-REQ-09`.

## Tasks & Acceptance

**Execution:**
- [x] `widget/widget_wpp.html` -- Wire `abrir-wpp` and `responder-wpp` listeners with closure-captured `chatId`, `1500 ms` visual lock (`Enviando...`, `data-sending="1"`, `disabled`), and offline gating (`hasPhone`).
- [x] `tests/widget-consistency.test.mjs` -- Verify static HTML invariants, shortcut IDs, `DEFAULT_QUICK_REPLIES` parity with `src/config.mjs`, and runtime interaction behavior (consolidating widget rendering & consistency tests into a single suite).
- [x] Run `npm test` and review all widget edge cases.

**Acceptance Criteria:**
- E02-REQ-06: WHEN the user taps `.chat-open`, the widget shall call `window.phonebox.run('abrir-wpp', chat.chatId)`.
- E02-REQ-07: WHEN the user taps a reply button, the widget shall call `responder-wpp` with `chatId * 100 + replyId` and disable it for `1500 ms` showing `Enviando...`.
- E02-REQ-08: IF `status !== "connected"`, THEN the widget shall disable all quick-reply buttons while keeping `abrir-wpp` enabled when `hasPhone` is true.
- E02-REQ-09 (OKR-2, OKR-3): WHEN `npm test` runs, `widget-consistency.test.mjs` shall verify shortcut IDs, zero forbidden sinks/wrappers, and reply ID parity with `src/config.mjs`.

## Implementation Notes

- Interações `abrir-wpp` e `responder-wpp` conectadas em `widget/widget_wpp.html` com debounce visual de `1500 ms`, limpeza de timers pendentes ao receber novo push e bloqueio offline seletivo (`hasPhone`), consolidadas em `tests/widget-consistency.test.mjs`.

## Review Triage Log

### Pass 1 (`quick`) — verdicts: 0 high, 2 low
- `tests/widget-consistency.test.mjs` (duplicate suite import) | verdict: `low` | route: `patch` | evidence: Consolidated `tests/widget-render.test.mjs` into `tests/widget-consistency.test.mjs` so `node --test` runs each widget suite once and matches `arch-spine` file layout.
- `tests/widget-consistency.test.mjs` (cross-realm `vm` prototype equality) | verdict: `low` | route: `patch` | evidence: Normalized `vm.runInNewContext` output via `JSON.parse(JSON.stringify(...))` before `assert.deepEqual` against `DEFAULT_QUICK_REPLIES`.

## Verification

**Automated:**
- `npm test` (39 passing tests across 8 suites).
