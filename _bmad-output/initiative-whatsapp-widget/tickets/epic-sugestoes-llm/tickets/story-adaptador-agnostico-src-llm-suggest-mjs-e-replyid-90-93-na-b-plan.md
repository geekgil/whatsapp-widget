---
title: 'Adaptador agnóstico src/llm-suggest.mjs e replyId 90..93 na bridge'
type: feature
ticket: 1
created: '2026-12-22'
status: built
baseline_revision: '431d45b2db3bc51ed22a26954b47343ec37f6706'
route: full
risk: medium
review: 'quick'
lenses_ran: ['quick']
review_loop_iteration: 0
context:
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
---

## Intent

**Traces:** E04-REQ-01, E04-REQ-02, E04-REQ-03, E04-REQ-04, E04-REQ-05, INV-1, INV-7, INV-8, OKR-1, OKR-2, OKR-3

**Problem:** O usuário precisa opcionalmente gerar 3 respostas curtas contextualizadas sob demanda (`replyId = 90`) e enviar uma delas com 1 toque (`replyId = 91..93`) reutilizando o shortcut `responder-wpp` existente, sem adicionar dependências npm, sem acoplar provedor/modelo no código, sem chamadas em segundo plano e invalidando sugestões caso chegue nova mensagem na conversa.

**Approach:** Criar `src/llm-suggest.mjs` usando exclusivamente `fetch` nativo com suporte a `LLM_PROVIDER=openai-compatible` e `LLM_PROVIDER=gemini`, timeout de `8 s` (`AbortSignal.timeout`), truncamento em `120` caracteres e higienização total de erros; integrar buffer curto de contexto em memória + mapa `aiSuggestionsByChatId` atrelado a `chat.updatedAt` em `src/bridge.mjs` para `replyId = 90` e `91..93`; e validar todos os fluxos e corridas em `tests/llm-suggest.test.mjs`.

## Boundaries & Constraints

**Always:**
- `INV-1`: Bind `aiSuggestions` to `chat.chatId` and `chat.updatedAt`; invalidate immediately when a new message arrives on that chat or during in-flight generation.
- `INV-7`: Truncate each suggestion to `<= 120` chars (`MAX_SUGGESTION_LEN = 120`) and keep push payloads `< 64 KiB`.
- `INV-8`: Invoke the LLM API strictly on explicit `replyId === 90` (`POST /reply`) without sending any WhatsApp message; send WhatsApp messages only on explicit `replyId` in `91..93`.
- Use zero new npm dependencies (native `fetch` only) and pass Gemini API key via `x-goog-api-key` header rather than URL query parameters.
- Never log `LLM_API_KEY`, prompts, contact names, phone numbers, or message/suggestion text.

**Never:**
- Never hardcode model names in source code (`LLM_MODEL` comes strictly from `env`).
- Never trigger LLM generation automatically on `messages.upsert`.
- Never modify `widget/widget_wpp.html` in this story (owned by Story `4.2`).

## Code Map

- `src/llm-suggest.mjs` -- Provider-agnostic LLM suggestion adapter (`getLlmConfig`, `isLlmEnabled`, `generateReplySuggestions`, `LlmSuggestError`, `MAX_SUGGESTION_LEN = 120`, `DEFAULT_LLM_TIMEOUT_MS = 8_000`).
- `src/bridge.mjs` -- Bounded per-chat context buffer, `aiSuggestionsByChatId` lifecycle (invalidation on inbound `messages.upsert` and eviction pruning), `buildPushPayload` `aiEnabled` + `item.aiSuggestions`, and `handleReplyCommand` support for `90` and `91..93`.
- `bin/wpp-action.mjs` -- Add localized `/api/notify` error copy for `NO_SUGGESTION` and `LLM_FAILED`.
- `tests/llm-suggest.test.mjs` -- Unit and bridge Unix-socket integration tests covering `E04-REQ-01`..`E04-REQ-05`.

## Tasks & Acceptance

**Execution:**
- [x] `src/llm-suggest.mjs` -- Implement `openai-compatible` and `gemini` adapters over native `fetch` with `8 s` timeout, JSON array extraction, `120`-char truncation, and secret-free errors.
- [x] `src/bridge.mjs` & `bin/wpp-action.mjs` -- Integrate `aiEnabled`, context ring buffer, `replyId = 90` (generate & push without sending), `replyId = 91..93` (send & clear), and immediate invalidation on new messages.
- [x] `tests/llm-suggest.test.mjs` -- Cover both providers, `replyId 90`, `replyId 91..93`, concurrent inbound message invalidation (`404 NO_SUGGESTION` & `409` mid-flight same-second race), HTTP 500 / malformed JSON / timeout resilience, and zero secret/PII leakage in logs.
- [x] Run `npm test` and review all invariants.

**Acceptance Criteria:**
- E04-REQ-01 (OKR-3): `src/llm-suggest.mjs` shall support `openai-compatible` and `gemini` providers via environment variables using native `fetch` only and truncate each of the 3 replies to `<= 120` chars.
- E04-REQ-02 (OKR-1): WHEN `POST /reply` receives `replyId === 90`, the bridge shall generate 3 short replies and push `aiSuggestions` without calling `sock.sendMessage`.
- E04-REQ-03 (OKR-2): WHEN `POST /reply` receives `replyId` in `91..93`, the bridge shall send the matching valid suggestion via `sock.sendMessage` and clear `aiSuggestions`.
- E04-REQ-04 (OKR-2): IF a new inbound message arrives for a chat with `aiSuggestions`, THEN the bridge shall clear those suggestions immediately and reject stale `91..93` taps with `404 NO_SUGGESTION`.
- E04-REQ-05: IF the LLM times out (`8 s`), fails HTTP, or returns invalid JSON, THEN the bridge shall return a controlled error without crashing or logging `LLM_API_KEY` or message text.

## Implementation Notes

- Adaptador `src/llm-suggest.mjs` e suporte a `replyId = 90..93` em `src/bridge.mjs` concluídos com zero dependências extras e cobertura completa de testes unitários, de corrida e de falhas seguras.

## Review Triage Log

### Pass 1 (`quick`) — verdicts: 1 high, 1 low
- `src/bridge.mjs` (same-second WhatsApp `messageTimestamp` in-flight LLM race) | verdict: `high` | route: `patch` | evidence: Added monotonic `chatRevisionByChatId` counter alongside `updatedAt` so a second message arriving within the same 1-second WhatsApp timestamp bucket invalidates in-flight `replyId = 90` generation (`409 NO_SUGGESTION`).
- `src/bridge.mjs` (standard reply `1..89` clearing `aiSuggestions`) | verdict: `low` | route: `patch` | evidence: Cleared `aiSuggestionsByChatId` and recorded outbound reply in `recentMessagesByChatId` when a standard quick reply is sent.

## Verification

**Automated:**
- `npm test` (49 passing tests across 12 suites).
