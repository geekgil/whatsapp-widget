---
title: 'Botão ✨ Sugerir e 3 opções XSS-safe no widget (opt-in)'
type: feature
ticket: 2
created: '2026-12-22'
status: built
baseline_revision: '27e4e3863d5dac375a0afaee9918911684b6a81f'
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

**Traces:** E04-REQ-06, INV-1, INV-4, INV-8, OKR-2, OKR-3

**Problem:** A bridge já publica `aiEnabled` e `item.aiSuggestions` e processa `replyId = 90..93`, mas o fragmento `widget/widget_wpp.html` ainda não exibe o botão discreto `✨ Sugerir` (`90`) nem as 3 opções geradas (`91..93`) quando `data.aiEnabled === true`.

**Approach:** Estender `widget/widget_wpp.html` de forma estritamente `opt-in` (`data.aiEnabled === true`) para renderizar `.btn-suggest` (`✨ Sugerir`, `replyId = 90`, feedback `Gerando...` com trava visual) e `.ai-suggestions` (até 3 botões `.btn-ai-choice` mapeados para `91..93` usando exclusivamente `textContent` e trava `Enviando...`), e estender `tests/widget-consistency.test.mjs` verificando paridade com `src/llm-suggest.mjs`, modo `opt-in`, XSS em texto vindo da LLM e envio `90..93`.

## Boundaries & Constraints

**Always:**
- `INV-1`: Encode `targetChatId * 100 + 90` and `targetChatId * 100 + (91 + idx)` from closure-captured `chat.chatId`.
- `INV-4`: Render every LLM suggestion exclusively via `textContent` and `setAttribute('aria-label', ...)`, never HTML parsing sinks.
- `INV-8`: Trigger `90` and `91..93` strictly on explicit user tap while `status === 'connected'`.
- Render zero AI elements when `data.aiEnabled !== true`.

**Never:**
- Never show `✨ Sugerir` or `aiSuggestions` when `data.aiEnabled` is `false` or absent.
- Never allow more than 3 AI choice buttons (`91..93`).

## Code Map

- `widget/widget_wpp.html` -- Add `.btn-suggest` and `.ai-suggestions` / `.btn-ai-choice` styles, constants `AI_SUGGEST_TRIGGER_ID = 90` & `AI_SUGGEST_CHOICE_IDS = [91, 92, 93]`, and opt-in rendering/handlers inside `renderPayload`.
- `tests/widget-consistency.test.mjs` -- Add parity assertions against `src/llm-suggest.mjs` and interactive DOM tests for `aiEnabled = false`, `aiEnabled = true` (`90` -> `Gerando...`), XSS suggestion payloads (`91..93`), and offline disabling.

## Tasks & Acceptance

**Execution:**
- [x] `widget/widget_wpp.html` -- Add opt-in `✨ Sugerir` (`90`) and `.ai-suggestions` (`91..93`) buttons rendered strictly via `textContent`.
- [x] `tests/widget-consistency.test.mjs` -- Verify `90..93` constant parity with `src/llm-suggest.mjs`, `aiEnabled` opt-in hiding, `Gerando...` lock, and literal XSS rendering of LLM suggestions.
- [x] Run `npm test` and verify full suite passes.

**Acceptance Criteria:**
- E04-REQ-06 (OKR-3): WHEN `data.aiEnabled === true`, the widget shall display `✨ Sugerir` (`90`, showing `Gerando...` on tap) and any `chat.aiSuggestions` (`91..93`) rendered via `textContent`; WHEN `data.aiEnabled` is `false` or absent, no AI controls shall appear in the DOM.

## Implementation Notes

- UI opt-in de sugestões de resposta por IA (`✨ Sugerir` -> `90` e 3 opções `91..93`) integrada em `widget/widget_wpp.html` exclusivamente com `createElement` + `textContent` e validada em `tests/widget-consistency.test.mjs`.

## Review Triage Log

### Pass 1 (`quick`) — verdicts: 0 high, 1 medium
- `widget/widget_wpp.html` (`aiSuggestions` index-to-`replyId` binding) | verdict: `medium` | route: `patch` | evidence: Bound `AI_SUGGEST_CHOICE_IDS[idx]` (`91 + idx`) before filtering empty strings so skipping a malformed slot never shifts a later suggestion onto an earlier `replyId`.

## Verification

**Automated:**
- `npm test` (51 passing tests across 13 suites).
