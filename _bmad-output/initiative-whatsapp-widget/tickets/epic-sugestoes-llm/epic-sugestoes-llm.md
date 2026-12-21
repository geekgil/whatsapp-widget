---
type: epic
title: "Sugestões de Resposta Sob Demanda (LLM Agnóstico)"
parent: initiative-whatsapp-widget
covers:
  - CAP-4
okrs:
  - OKR-1
  - OKR-2
  - OKR-3
invariants:
  - INV-1
  - INV-4
  - INV-7
  - INV-8
sources:
  - _bmad-output/initiative-whatsapp-widget/prd-whatsapp-widget/prd-whatsapp-widget.md
  - _bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
companions:
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
  - _bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md
after:
  - epic-bridge-whatsapp
  - epic-widget-painel
refined: true
risk: medium
---

# Sugestões de Resposta Sob Demanda (LLM Agnóstico)

## Description

Adiciona geração opcional e sob demanda de 3 respostas curtas contextualizadas via adaptador agnóstico a provedor de LLM (`src/llm-suggest.mjs`, usando apenas `fetch` nativo do Node 24) com suporte a `openai-compatible` e `gemini` nativo. Reutiliza o atalho `responder-wpp` existente (`replyId = 90` para sugerir, `91..93` para enviar), sem chamadas automáticas em segundo plano e com invalidação automática se chegar nova mensagem no chat.

## Outcome

O usuário toca em `✨ Sugerir` em qualquer conversa e recebe 3 opções curtas no tom da conversa em poucos segundos, escolhendo enviar uma delas com 1 toque ou ignorar — com zero custo em segundo plano e liberdade para trocar de provedor LLM via variáveis de ambiente.

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Stories |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-1 | Tempo de geração das 3 sugestões (sob demanda) | Não existe | `<= 3 s` (p95) | `<= 1,5 s` (p95) | `<= 1 s` (p95) | Log estruturado `pino` (`latencyMs`, sem PII) | `S1` |
| OKR-2 | Segurança contra envio fora de contexto | Não existe | `100%` invalidadas ao chegar nova msg | Timeout `8 s` e rejeição segura `NO_SUGGESTION` | Fallback limpo sem afetar respostas fixas | Testes unitários/integração de corrida | `S1`, `S2` |
| OKR-3 | Higiene de segredos e zero deps extras | Não existe | Zero `LLM_API_KEY` em log/Git, zero dep npm nova | Teste de ambos os adaptadores (`gemini` e `openai-compatible`) | `aiEnabled: false` oculta botão completamente | `node --test` e `/ponytail-review` | `S1`, `S2` |

## Invariants

- **INV-1 — Destinatário estável:** The bridge shall bind generated `aiSuggestions` to the chat's `chatId` and `lastMessageAt`.
- **INV-4 — Renderização sem XSS:** The widget shall render AI-generated suggestion text using `textContent`, never `innerHTML`.
- **INV-7 — Limite payload:** The bridge shall truncate each suggestion to `120` chars and keep total push payload strictly under `64 KiB`.
- **INV-8 — Ação humana:** The bridge shall invoke the LLM API only on explicit `replyId = 90` taps and send WhatsApp messages only on `replyId = 91..93` taps.

## Requirements

- **E04-REQ-01 (OKR-3) — Adaptador agnóstico sem deps:** `src/llm-suggest.mjs` shall support `openai-compatible` and `gemini` providers via environment variables using native `fetch` only.
- **E04-REQ-02 (OKR-1) — Geração sob demanda (`replyId = 90`):** WHEN `POST /reply` receives `replyId === 90`, the bridge shall generate three short replies without sending any WhatsApp message.
- **E04-REQ-03 (OKR-2) — Envio de sugestão escolhida (`replyId = 91..93`):** WHEN `POST /reply` receives `replyId` in `91..93`, the bridge shall send the matching valid suggestion and clear `aiSuggestions`.
- **E04-REQ-04 (OKR-2) — Invalidação por nova mensagem:** IF a new inbound message arrives for a chat with `aiSuggestions`, THEN the bridge shall clear those suggestions immediately.
- **E04-REQ-05 — Falha e timeout seguros:** IF the LLM times out (`8 s`) or returns invalid JSON, THEN the bridge shall return an error without logging secrets or message text.
- **E04-REQ-06 (OKR-3) — UI `opt-in` e XSS-safe:** WHEN `data.aiEnabled === true`, the widget shall display `✨ Sugerir` (`90`) and any `chat.aiSuggestions` (`91..93`) rendered via `textContent`.

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** | Adaptador agnóstico `src/llm-suggest.mjs`, buffer de contexto e suporte `replyId 90..93` na bridge com testes | `E04-REQ-01`, `E04-REQ-02`, `E04-REQ-03`, `E04-REQ-04`, `E04-REQ-05` | `INV-1`, `INV-7`, `INV-8` | `OKR-1`, `OKR-2`, `OKR-3` |
| **S2** | Botão `✨ Sugerir`, renderização XSS-safe das 3 opções e estado `aiEnabled` no widget | `E04-REQ-06` | `INV-1`, `INV-4`, `INV-8` | `OKR-2`, `OKR-3` |

## Done when

- `node --test tests/llm-suggest.test.mjs` passa cobrindo `openai-compatible`, `gemini` nativo, timeout, JSON malformado, `replyId 90..93`, truncamento `<= 120` chars e invalidação ao chegar nova mensagem.
- Sem `LLM_PROVIDER`/`LLM_MODEL` definidos, `aiEnabled` é `false` e o widget não exibe o botão `✨`.
- Zero dependências npm novas adicionadas e zero `LLM_API_KEY`/conteúdo de mensagem nos logs.

## Boundaries

- Non-goal: envio automático de resposta gerada por IA sem toque humano.
- Non-goal: geração proativa em segundo plano para mensagens recebidas.
- Non-goal: armazenamento permanente de histórico completo de mensagens em disco (apenas janela curta em memória por chat ativo).

## References

- parent — `_bmad-output/initiative-whatsapp-widget/initiative-whatsapp-widget.md`, section Capabilities
- architecture — `_bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md`, section AI and probabilistic boundaries (`AD-8`)
- design — `_bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md#quick-reply-interaction`
