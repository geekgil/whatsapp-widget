---
id: 2
type: story
title: "Botão ✨ Sugerir e 3 opções XSS-safe no widget (opt-in)"
parent: epic-sugestoes-llm
covers:
  - E04-REQ-06
okrs:
  - OKR-2
  - OKR-3
invariants:
  - INV-1
  - INV-4
  - INV-8
context:
  - _bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
after:
  - 1
  - "2.2"
refined: false
hitl: false
risk: low
---

# Botão ✨ Sugerir e 3 opções XSS-safe no widget (opt-in)

## Description

Adiciona ao `widget/widget_wpp.html` o botão discreto `✨ Sugerir` (`replyId = 90`, visível somente quando `data.aiEnabled === true`) e a faixa opcional de 3 sugestões acionáveis (`replyId = 91..93`) renderizadas exclusivamente via `textContent`, mantendo a interface idêntica e limpa para quem não configurar um provedor LLM.

## Requirements

- **E04-REQ-06 (OKR-3) — UI `opt-in` e XSS-safe:** WHEN `data.aiEnabled === true`, the widget shall display `✨ Sugerir` (`90`) and any `chat.aiSuggestions` (`91..93`) rendered via `textContent`.

## Invariants & Boundaries

- Binding invariants: `INV-1`, `INV-4` (zero `innerHTML` para texto vindo da LLM), `INV-8` (envio somente ao tocar em `91..93`).
- Must not change: quando `data.aiEnabled` for `false` ou ausente, o botão `✨ Sugerir` e a área de sugestões não devem ser renderizados.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E04-REQ-06 | `data.aiEnabled = false` | Nenhum botão `✨ Sugerir` no DOM | Teste / preview |
| E04-REQ-06 | `data.aiEnabled = true`, toque em `✨ Sugerir` | Chama `phonebox.run('responder-wpp', chatId * 100 + 90)` e mostra `Gerando...` | Teste / preview |
| E04-REQ-06 | Sugestão contendo `<img src=x onerror=alert(1)>` | Renderizada literalmente via `textContent`; toque chama `chatId * 100 + 91..93` | `tests/widget-consistency.test.mjs` |

Verify: Rodar `npm test` confirmando paridade de `replyId 90..93`, zero `innerHTML` e comportamento `opt-in` no widget.

## References

- parent — `_bmad-output/initiative-whatsapp-widget/tickets/epic-sugestoes-llm/epic-sugestoes-llm.md`, section Requirements
- design — `_bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md#quick-reply-interaction`
- architecture — `_bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md`, section Invariants and decisions (`AD-8`)
