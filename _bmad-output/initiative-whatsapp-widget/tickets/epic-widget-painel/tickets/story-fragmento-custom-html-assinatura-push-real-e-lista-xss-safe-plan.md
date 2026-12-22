---
title: 'Fragmento Custom HTML, assinatura push real e lista XSS-safe'
type: feature
ticket: 1
created: '2026-12-22'
status: built
baseline_revision: '2961434ad7ebfa1c373207b0ec5a372545b9760c'
route: full
risk: low
review: 'quick'
lenses_ran: ['quick']
review_loop_iteration: 0
context:
  - _bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md
  - _bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/mockups/widget-preview.html
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
---

## Intent

**Traces:** E02-REQ-01, E02-REQ-02, E02-REQ-03, E02-REQ-04, E02-REQ-05, INV-4, INV-7, OKR-1, OKR-3

**Problem:** O painel PhoneBox injeta o widget Custom HTML (`type: "html"`) concatenado após o `HTML_PRELUDE` (que define `overflow: hidden` no `html,body` e nenhum CSP). Ainda não existe o fragmento `widget/widget_wpp.html` que escuta `window.phonebox.on('push', ...)`, lê `whatsapp_recentes.data` defensivamente e renderiza o banner de estado e a lista rolável de conversas exclusivamente com `createElement` e `textContent`.

**Approach:** Criar `widget/widget_wpp.html` como fragmento puro (`<style>`, `<div class="pb-wpp-root">`, `<script>`) com `overflow-y: auto; touch-action: pan-y` em `.pb-wpp-list`, microcopy exata de `EXPERIENCE.md` para todos os estados (`connected`, `reconnecting`, `qr_required`, `logged_out`, vazio e aguardando), formatação `HH:MM` (`pt-BR`) e construção de DOM 100% XSS-safe, validado por simulação de DOM em `tests/widget-render.test.mjs`.

## Boundaries & Constraints

**Always:**
- `INV-4`: Build every dynamic node exclusively via `document.createElement`, `textContent`, and `setAttribute('aria-label', ...)`.
- `INV-7`: Read `pushMap?.whatsapp_recentes?.data` defensively without assuming `pushMap` or `items` exist.
- Omit document-level wrappers (`doctype`, `html`, `head`, `body`) so PhoneBox `HTML_PRELUDE` is never duplicated.
- Apply `overflow-y: auto; touch-action: pan-y` on `.pb-wpp-list` inside `.pb-wpp-root` (`height: 100vh; overflow: hidden`).

**Never:**
- Never include `innerHTML`, `outerHTML`, `insertAdjacentHTML`, inline event attributes, or document wrappers anywhere in `widget/widget_wpp.html`.
- Never wire `phonebox.run('abrir-wpp' | 'responder-wpp')` or `1500 ms` debounce in this story (owned by Story `2.2`, which also adds `tests/widget-consistency.test.mjs`).
- Never render AI suggestion controls (`replyId 90..93`) in this story (owned by Story `4.2`).

## Code Map

- `widget/widget_wpp.html` -- New Custom HTML fragment with dark theme CSS, `.pb-wpp-bar` (`aria-live="polite"`), `.pb-wpp-list` (`overflow-y: auto; touch-action: pan-y`), `window.phonebox.on('push', ...)` subscription, and XSS-safe card rendering.
- `tests/widget-render.test.mjs` -- Automated sandbox simulation test (`node:vm` with minimal DOM stub) verifying fragment rules, `phonebox.on('push')` live updates, all connection/empty states from `EXPERIENCE.md`, and literal XSS rendering.

## Tasks & Acceptance

**Execution:**
- [x] `widget/widget_wpp.html` -- Implement fragment layout, dark styles, connection banner (`EXPERIENCE.md`), defensive `whatsapp_recentes.data` reader, and XSS-safe card list.
- [x] `tests/widget-render.test.mjs` -- Test `E02-REQ-01` through `E02-REQ-05` in `node --test`.
- [x] Run `npm test` and review against `EXPERIENCE.md` and `INV-4`/`INV-7`.

**Acceptance Criteria:**
- E02-REQ-01: The widget shall omit document-level HTML wrappers and apply `overflow-y: auto; touch-action: pan-y` on `.pb-wpp-list`.
- E02-REQ-02 (OKR-1): WHEN the widget loads, it shall register `window.phonebox.on('push', ...)` and read `whatsapp_recentes.data`.
- E02-REQ-03: WHEN `status` is `connected`, `reconnecting`, `qr_required`, or `logged_out`, the widget shall display the matching banner copy from `EXPERIENCE.md`.
- E02-REQ-04: IF no envelope exists or `items` is empty, THEN the widget shall display the matching neutral message.
- E02-REQ-05: WHEN rendering names, previews, and timestamps, the widget shall use only `createElement` and `textContent` with zero HTML parsing sinks.

## Implementation Notes

- Fragmento `widget/widget_wpp.html` criado com layout escuro rolável, assinatura `window.phonebox.on('push', ...)` e renderização 100% via `createElement` + `textContent`, coberto por 36 testes automatizados passando.

## Review Triage Log

### Pass 1 (`quick`) — verdicts: 0 high, 2 low
- `widget/widget_wpp.html` (`MAX_CHAT_ID` bound & duplicate reply IDs) | verdict: `low` | route: `patch` | evidence: Added `chatId <= 9999999` bound and `seen` deduplication in `normalizeQuickReplies` to match `src/config.mjs` and `src/codec.mjs`.
- `widget/widget_wpp.html` (`DEFAULT_QUICK_REPLIES` naming) | verdict: `low` | route: `patch` | evidence: Renamed fallback constant to `DEFAULT_QUICK_REPLIES` for direct parity verification in Story `2.2`.

## Verification

**Automated:**
- `npm test` (36 passing tests across 7 suites).
