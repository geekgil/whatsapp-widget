---
type: epic
title: "Widget Custom HTML no Painel PhoneBox"
parent: initiative-whatsapp-widget
covers:
  - CAP-2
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
  - _bmad-output/research/phonebox-baileys-integracao.md
  - _bmad-output/initiative-whatsapp-widget/prd-whatsapp-widget/prd-whatsapp-widget.md
  - _bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
companions:
  - _bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md
  - _bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/mockups/widget-preview.html
after:
  - epic-bridge-whatsapp
refined: true
risk: medium
---

# Widget Custom HTML no Painel PhoneBox

## Description

Entrega o fragmento `widget/widget_wpp.html` pronto para colar no widget **Custom HTML** do PhoneBox, consumindo `window.phonebox.on('push', ...)` e o envelope `entry.data`, exibindo estados de conexão e até 15 conversas com 4 botões de resposta rápida, scroll fluido e renderização totalmente protegida contra XSS.

## Outcome

O usuário visualiza o status real do WhatsApp e suas conversas não lidas no painel PhoneBox, tocando em uma conversa para abrir no PC ou em uma resposta rápida sem risco de XSS nem deslocamento de índice.

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Stories |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-1 | Atualização em tempo real no widget | Evento inexistente | Atualiza ao receber `push` | Atualiza sem reload (`< 1,5 s` total) | Mantém scroll e feedback imediato | Inspeção em painel/preview com push simulado | `S1`, `S2` |
| OKR-2 | Codificação segura de resposta rápida | Índice posicional `0..14` | `chatId * 100 + replyId` | Trava visual contra duplo toque | Estado visual atualizado após envio | Testes de consistência e mockup/iframe | `S2` |
| OKR-3 | Higiene XSS e acessibilidade | `innerHTML` sem escape | Zero `innerHTML`/`onclick` | `aria-label` e `aria-live` válidos | Contraste e toque validados no celular | `tests/widget-consistency.test.mjs` e revisão manual | `S1`, `S2` |

## Invariants

- **INV-1 — Destinatário estável:** The widget shall encode actions using `chat.chatId` (never array index) for `abrir-wpp` and `responder-wpp`.
- **INV-4 — Renderização sem XSS:** The widget shall render all dynamic text using `document.createElement` and `textContent`, never `innerHTML`.
- **INV-7 — Leitura segura do envelope:** The widget shall read `pushMap?.whatsapp_recentes?.data` defensively and never assume raw `{ items }`.
- **INV-8 — Ação humana:** The widget shall send `responder-wpp` only on explicit button click while `status === "connected"`.

## Requirements

- **E02-REQ-01 — Fragmento HTML e scroll:** The widget shall omit `<!DOCTYPE html>` wrappers and apply `overflow-y: auto; touch-action: pan-y` on `.pb-wpp-list`.
- **E02-REQ-02 (OKR-1) — Assinatura push real:** WHEN the widget loads, it shall register `window.phonebox.on('push', ...)` and read `whatsapp_recentes.data`.
- **E02-REQ-03 — Banner de conexão:** WHEN `status` is `connected`, `reconnecting`, `qr_required`, or `logged_out`, the widget shall display the matching banner copy from `EXPERIENCE.md`.
- **E02-REQ-04 — Estado vazio e carregando:** IF no envelope exists or `items` is empty, THEN the widget shall display the matching neutral message.
- **E02-REQ-05 — Renderização XSS-safe:** WHEN rendering names, previews, and timestamps, the widget shall use only `createElement` and `textContent` with zero `innerHTML`.
- **E02-REQ-06 — Ação abrir conversa:** WHEN the user taps `.chat-open`, the widget shall call `window.phonebox.run('abrir-wpp', chat.chatId)`.
- **E02-REQ-07 — Ação resposta rápida e debounce:** WHEN the user taps a reply button, the widget shall call `responder-wpp` with `chatId * 100 + replyId` and disable it for `1500 ms`.
- **E02-REQ-08 — Bloqueio desconectado:** IF `status !== "connected"`, THEN the widget shall disable all quick-reply buttons while keeping `abrir-wpp` enabled when `hasPhone` is true.
- **E02-REQ-09 (OKR-2, OKR-3) — Teste de consistência:** WHEN `npm test` runs, `widget-consistency.test.mjs` shall verify shortcut IDs, zero `innerHTML`, and reply ID parity with `src/config.mjs`.

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** | Fragmento `widget_wpp.html`, assinatura `phonebox.on('push')`, banner de conexão e lista XSS-safe | `E02-REQ-01`, `E02-REQ-02`, `E02-REQ-03`, `E02-REQ-04`, `E02-REQ-05` | `INV-4`, `INV-7` | `OKR-1`, `OKR-3` |
| **S2** | Interações `abrir-wpp` / `responder-wpp`, debounce, bloqueio offline e teste de consistência | `E02-REQ-06`, `E02-REQ-07`, `E02-REQ-08`, `E02-REQ-09` | `INV-1`, `INV-4`, `INV-8` | `OKR-1`, `OKR-2`, `OKR-3` |

## Done when

- `widget/widget_wpp.html` cola diretamente no widget **Custom HTML** do PhoneBox sem `<!DOCTYPE html>` duplicado e com scroll funcional.
- `tests/widget-consistency.test.mjs` passa no `npm test` confirmando zero `innerHTML`, zero `onclick`, IDs `abrir-wpp`/`responder-wpp` e paridade de `QUICK_REPLIES`.
- Todos os estados de `EXPERIENCE.md` são exibidos com contraste e acessibilidade (`aria-label`, `aria-live`).

## Boundaries

- Non-goal: opção *Push key* (inexistente no widget `type: "html"` do PhoneBox).
- Non-goal: campo de texto livre ou upload de mídia.
- Non-goal: lógica de rede ou chamada `fetch` direta à bridge dentro do iframe.

## References

- parent — `_bmad-output/initiative-whatsapp-widget/initiative-whatsapp-widget.md`, section Capabilities
- design — `_bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md`, todas as seções
- design — `_bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/mockups/widget-preview.html`
- architecture — `_bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md`, seção Capability map
