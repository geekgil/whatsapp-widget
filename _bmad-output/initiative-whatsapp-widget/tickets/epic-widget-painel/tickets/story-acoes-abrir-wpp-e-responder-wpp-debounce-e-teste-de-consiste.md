---
id: 2
type: story
title: "Ações abrir-wpp e responder-wpp, debounce e teste de consistência"
parent: epic-widget-painel
covers:
  - E02-REQ-06
  - E02-REQ-07
  - E02-REQ-08
  - E02-REQ-09
okrs:
  - OKR-1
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
refined: false
hitl: false
risk: low
---

# Ações abrir-wpp e responder-wpp, debounce e teste de consistência

## Description

Conecta os botões nativos do widget às ações `abrir-wpp` (`chat.chatId`) e `responder-wpp` (`chat.chatId * 100 + replyId`) com debounce visual de `1500 ms`, bloqueio quando offline e teste automatizado `tests/widget-consistency.test.mjs` garantindo ausência de `innerHTML`/`onclick`, IDs hifenizados e paridade de `QUICK_REPLIES` com `src/config.mjs`.

## Requirements

- **E02-REQ-06 — Ação abrir conversa:** WHEN the user taps `.chat-open`, the widget shall call `window.phonebox.run('abrir-wpp', chat.chatId)`.
- **E02-REQ-07 — Ação resposta rápida e debounce:** WHEN the user taps a reply button, the widget shall call `responder-wpp` with `chatId * 100 + replyId` and disable it for `1500 ms`.
- **E02-REQ-08 — Bloqueio desconectado:** IF `status !== "connected"`, THEN the widget shall disable all quick-reply buttons while keeping `abrir-wpp` enabled when `hasPhone` is true.
- **E02-REQ-09 (OKR-2, OKR-3) — Teste de consistência:** WHEN `npm test` runs, `widget-consistency.test.mjs` shall verify shortcut IDs, zero `innerHTML`, and reply ID parity with `src/config.mjs`.

## Invariants & Boundaries

- Binding invariants: `INV-1`, `INV-4`, `INV-8`.
- Must not change: `chatId` deve vir de `chat.chatId` fechado no closure do listener, nunca de posição no array. Renderizar botões a partir de `data.quickReplies` (fallback padrão de `AD-9`).

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E02-REQ-06 | Toque em `.chat-open` do chat `chatId=12` | `phonebox.run('abrir-wpp', 12)` | Simulação / teste |
| E02-REQ-07 | Toque em `Já respondo` (`replyId=1`) do chat `chatId=12` | `phonebox.run('responder-wpp', 1201)`; botão mostra `Enviando...` e `disabled` por `1500 ms` | Simulação / teste |
| E02-REQ-08 | `status: "reconnecting"` com `hasPhone: true` | Botões `.btn-reply` com `disabled=true`; `.chat-open` clicável | Simulação / teste |
| E02-REQ-09 | `node --test tests/widget-consistency.test.mjs` | Zero `innerHTML`/`onclick`/`<!doctype`/`phonebox:data`; IDs `abrir-wpp`/`responder-wpp`; `QUICK_REPLIES` sincronizados | `npm test` |

Verify: Rodar `npm test` e confirmar `tests/widget-consistency.test.mjs` verde; alterar um `replyId` em teste negativo mental confirma detecção imediata da divergência.

## References

- parent — `_bmad-output/initiative-whatsapp-widget/tickets/epic-widget-painel/epic-widget-painel.md`, section Requirements
- design — `_bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md#quick-reply-interaction`
- design — `_bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md#microcopy-and-accessibility`
- architecture — `_bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md`, section Invariants and decisions (`AD-3`, `AD-6`)
