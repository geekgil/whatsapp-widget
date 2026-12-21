---
id: 1
type: story
title: "Fragmento Custom HTML, assinatura push real e lista XSS-safe"
parent: epic-widget-painel
covers:
  - E02-REQ-01
  - E02-REQ-02
  - E02-REQ-03
  - E02-REQ-04
  - E02-REQ-05
okrs:
  - OKR-1
  - OKR-3
invariants:
  - INV-4
  - INV-7
context:
  - _bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md
  - _bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/mockups/widget-preview.html
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
after:
  - "1.2"
refined: false
hitl: false
risk: low
---

# Fragmento Custom HTML, assinatura push real e lista XSS-safe

## Description

Cria `widget/widget_wpp.html` como fragmento pronto para o widget **Custom HTML** do PhoneBox (sem `<!DOCTYPE html>` duplicado), assinando `window.phonebox.on('push', ...)`, lendo o envelope `whatsapp_recentes.data`, exibindo o banner de estado da conexão e renderizando conversas com rolagem `overflow-y: auto; touch-action: pan-y` e proteção total contra XSS.

## Requirements

- **E02-REQ-01 — Fragmento HTML e scroll:** The widget shall omit `<!DOCTYPE html>` wrappers and apply `overflow-y: auto; touch-action: pan-y` on `.pb-wpp-list`.
- **E02-REQ-02 (OKR-1) — Assinatura push real:** WHEN the widget loads, it shall register `window.phonebox.on('push', ...)` and read `whatsapp_recentes.data`.
- **E02-REQ-03 — Banner de conexão:** WHEN `status` is `connected`, `reconnecting`, `qr_required`, or `logged_out`, the widget shall display the matching banner copy from `EXPERIENCE.md`.
- **E02-REQ-04 — Estado vazio e carregando:** IF no envelope exists or `items` is empty, THEN the widget shall display the matching neutral message.
- **E02-REQ-05 — Renderização XSS-safe:** WHEN rendering names, previews, and timestamps, the widget shall use only `createElement` and `textContent` with zero `innerHTML`.

## Invariants & Boundaries

- Binding invariants: `INV-4` (zero `innerHTML`/`onclick`), `INV-7` (leitura defensiva de `entry.data`).
- Must not change: não instruir uso de opção *Push key* (inexistente no widget `type: "html"` do PhoneBox).

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E02-REQ-01 | Inspeção de `widget/widget_wpp.html` | Sem `<!doctype`/`<html`/`<head`; `.pb-wpp-list` possui `overflow-y: auto` e `touch-action: pan-y` | Inspeção / teste |
| E02-REQ-02 | `window.phonebox.on('push', fn)` chamado com `{ whatsapp_recentes: { data: { status: "connected", items: [...] } } }` | Lista atualizada imediatamente | Preview / simulação |
| E02-REQ-03/04 | Alternar `undefined`, `empty`, `reconnecting`, `qr_required`, `logged_out` | Banner e microcopy idênticos a `EXPERIENCE.md` | Preview visual |
| E02-REQ-05 | `name: "<img src=x onerror=alert(1)>"` | Texto exibido literalmente; zero execução de JS | Inspeção + teste |

Verify: Colar `widget/widget_wpp.html` em um iframe precedido pelo `HTML_PRELUDE` (ou no PhoneBox local) e confirmar todos os estados de conexão e o texto `<img ...>` renderizado literalmente.

## References

- parent — `_bmad-output/initiative-whatsapp-widget/tickets/epic-widget-painel/epic-widget-painel.md`, section Requirements
- design — `_bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md#surfaces-and-layout`
- design — `_bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md#connection-states`
- design — `_bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md#chat-card-anatomy`
- design — `_bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/mockups/widget-preview.html`
