---
id: 1
type: story
title: "Adaptador agnóstico src/llm-suggest.mjs e replyId 90..93 na bridge"
parent: epic-sugestoes-llm
covers:
  - E04-REQ-01
  - E04-REQ-02
  - E04-REQ-03
  - E04-REQ-04
  - E04-REQ-05
okrs:
  - OKR-1
  - OKR-2
  - OKR-3
invariants:
  - INV-1
  - INV-7
  - INV-8
context:
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
after:
  - "1.3"
refined: false
hitl: false
risk: medium
---

# Adaptador agnóstico src/llm-suggest.mjs e replyId 90..93 na bridge

## Description

Implementa `src/llm-suggest.mjs` com `fetch` nativo do Node 24 suportando dois formatos configuráveis por ambiente (`openai-compatible` e `gemini` nativo — padrão recomendado: Gemini Flash-Lite) e integra `replyId = 90` (gerar 3 sugestões curtas sem enviar no WhatsApp) e `91..93` (enviar a opção escolhida) na bridge, com invalidação automática ao chegar nova mensagem no chat.

## Requirements

- **E04-REQ-01 (OKR-3) — Adaptador agnóstico sem deps:** `src/llm-suggest.mjs` shall support `openai-compatible` and `gemini` providers via environment variables using native `fetch` only.
- **E04-REQ-02 (OKR-1) — Geração sob demanda (`replyId = 90`):** WHEN `POST /reply` receives `replyId === 90`, the bridge shall generate three short replies without sending any WhatsApp message.
- **E04-REQ-03 (OKR-2) — Envio de sugestão escolhida (`replyId = 91..93`):** WHEN `POST /reply` receives `replyId` in `91..93`, the bridge shall send the matching valid suggestion and clear `aiSuggestions`.
- **E04-REQ-04 (OKR-2) — Invalidação por nova mensagem:** IF a new inbound message arrives for a chat with `aiSuggestions`, THEN the bridge shall clear those suggestions immediately.
- **E04-REQ-05 — Falha e timeout seguros:** IF the LLM times out (`8 s`) or returns invalid JSON, THEN the bridge shall return an error without logging secrets or message text.

## Invariants & Boundaries

- Binding invariants: `INV-1`, `INV-7` (cada sugestão truncada em `120` chars), `INV-8` (zero chamada LLM automática em segundo plano).
- Must not change: nunca adicionar dependência npm nova nem logar `LLM_API_KEY`, prompt ou conteúdo de mensagem.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E04-REQ-01 | `LLM_PROVIDER=openai-compatible` e `LLM_PROVIDER=gemini` com `fetch` mockado | Ambos retornam `string[3]` truncadas em `<= 120` chars | `node --test tests/llm-suggest.test.mjs` |
| E04-REQ-02 | `POST /reply { chatId: 1, replyId: 90 }` | `sock.sendMessage` não chamado; push inclui `aiSuggestions` com 3 itens | Teste integrado |
| E04-REQ-03 | `POST /reply { chatId: 1, replyId: 92 }` | `sock.sendMessage` chamado com a opção 2; `aiSuggestions` limpo | Teste integrado |
| E04-REQ-04 | Nova msg chega no `chatId = 1` após geração | `aiSuggestions` removido; `replyId: 92` retorna `404 NO_SUGGESTION` | Teste de corrida |
| E04-REQ-05 | Mock retorna HTTP 500, JSON inválido ou timeout | Erro controlado sem crash e sem `LLM_API_KEY` no log | Teste negativo |

Verify: Rodar `node --test tests/llm-suggest.test.mjs` e confirmar todos os casos positivos e negativos verdes.

## References

- parent — `_bmad-output/initiative-whatsapp-widget/tickets/epic-sugestoes-llm/epic-sugestoes-llm.md`, section Requirements
- architecture — `_bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md`, section AI and probabilistic boundaries (`AD-8`)
