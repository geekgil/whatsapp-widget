---
title: "Quick UX Spec — WhatsApp Widget para PhoneBox"
template: ux-quick
label: "Quick UX Spec"
version: 1.0.0
category: ux-product
status: final
created: "2026-12-21"
updated: "2026-12-21"
mode: fast
view: offer
companions:
  - EXPERIENCE.md
sources:
  - _bmad-output/research/phonebox-baileys-integracao.md
  - _bmad-output/initiative-whatsapp-widget/prd-whatsapp-widget/prd-whatsapp-widget.md
---

# Quick UX Spec — WhatsApp Widget para PhoneBox

## Table of Contents

- [Goal and surfaces](#goal-and-surfaces)
- [Key flow](#key-flow)
- [States and microcopy](#states-and-microcopy)
- [Visual direction and mockups](#visual-direction-and-mockups)
- [Open questions](#open-questions)

## Goal and surfaces

Esta especificação resume a experiência do widget **Custom HTML** (`type: "html"`) no painel de mesa do PhoneBox (celular Android na horizontal ou vertical em suporte de mesa). O contrato detalhado e normativo vive em [EXPERIENCE.md](EXPERIENCE.md) — em caso de divergência, `EXPERIENCE.md` prevalece.

- **Superfície única:** card do widget `widget/widget_wpp.html` dentro do grid do PhoneBox (tamanho recomendado: `w: 4..6`, `h: 5..8`).
- **Seções principais:** cabeçalho compacto de status da conexão + lista vertical rolável de até 15 conversas 1:1 com 4 botões de resposta rápida em cada card.
- **Restrições herdadas do host:** fundo transparente sobre o card escuro do PhoneBox, fonte do sistema (`Roboto, "Segoe UI", system-ui, sans-serif`), texto `#eef2f6`, `overflow-y: auto; touch-action: pan-y` sobrescrevendo o `overflow: hidden` do `HTML_PRELUDE`.

## Key flow

**Fluxo principal — Triar e responder em 1 toque (Gileade, `UJ-2`):**
1. Uma mensagem direta chega na bridge e atualiza `whatsapp_recentes` via `POST /api/push/whatsapp_recentes`.
2. O widget recebe o objeto via `window.phonebox.on('push', ...)` e renderiza o card de *João* (`chatId = 12`) no topo com borda esquerda verde (`#25d366`) e prévia truncada em 140 caracteres.
3. Gileade toca em **"Já respondo"**; o botão exibe feedback imediato (`Enviando...`) e é desabilitado localmente por 1,5 s para evitar toque duplo acidental.
4. O widget dispara `window.phonebox.run('responder-wpp', 1201)` (usando `chatId` estável — mesmo que *Maria* mande mensagem no mesmo instante, `1201` continua pertencendo a *João*).
5. Quando a bridge confirma o envio, ela atualiza `lastMessage` para `Você: Já te respondo!`, limpa `unread: false` e reenvia o push; o card perde a barra verde.
- **Ramo alternativo (abrir conversa, `UJ-3`):** tocar no cabeçalho ou na prévia dispara `window.phonebox.run('abrir-wpp', 12)` para abrir o chat no navegador padrão.
- **Ramo de falha:** se a bridge estiver em `reconnecting`, `qr_required` ou `logged_out`, os botões de resposta ficam desabilitados visualmente com banner claro no topo.

## States and microcopy

| Estado | Gatilho | Comportamento visual | Microcopy exata |
| --- | --- | --- | --- |
| **Carregando** | Sem payload ainda | Texto neutro centralizado | `Aguardando dados do PhoneBox...` |
| **Conectado (com chats)** | `status === "connected"` e `items.length > 0` | Ponto verde discreto + lista rolável | `WhatsApp conectado` |
| **Conectado (vazio)** | `status === "connected"` e `items.length === 0` | Estado vazio calmo | `Nenhuma conversa recente.` |
| **Reconectando** | `status === "reconnecting"` | Banner âmbar no topo; botões de resposta desabilitados | `Reconectando ao WhatsApp...` |
| **QR necessário** | `status === "qr_required"` | Banner âmbar; botões desabilitados | `Pareie no terminal (QR Code)` |
| **Deslogado** | `status === "logged_out"` | Banner vermelho; botões desabilitados | `Sessão desconectada. Reautentique no PC.` |
| **Envio imediato** | Toque em resposta rápida | Estado transitório por botão (`~1,5 s`) | `Enviando...` |

Detalhes completos de layout, alvos de toque e acessibilidade em [EXPERIENCE.md#connection-states](EXPERIENCE.md#connection-states) e [EXPERIENCE.md#microcopy-and-accessibility](EXPERIENCE.md#microcopy-and-accessibility).

## Visual direction and mockups

- **Herança visual:** tema escuro nativo do PhoneBox (`#eef2f6`, `rgba(255,255,255,0.06)` para cards, `#94a3b8` para metadados) + acento verde WhatsApp (`#25d366` / `#4ade80`) exclusivamente para indicar não lidas, status conectado e botões de ação rápida.
- **Protótipo interativo autocontido:** [mockups/widget-preview.html](mockups/widget-preview.html) — permite alternar ao vivo entre todos os estados (`Conectado`, `Vazio`, `Reconectando`, `QR necessário`, `Deslogado`), testar a simulação de chegada concorrente de mensagem (*João* vs *Maria*) sem perder o `chatId` e validar visualmente o layout em tamanho de painel de mesa.

## Open questions

- **OQ-UX-1:** Em telas muito estreitas (`w: 3`), os 4 botões de resposta devem quebrar em grade 2×2 ou em linha com `flex-wrap`? (Recomendação atual em `EXPERIENCE.md`: `flex-wrap` com altura mínima de toque confortável de `30–34px`, ajustando para `2×2` em `max-width: 280px`.)
- **OQ-UX-2:** Confirmar as 4 etiquetas curtas dos botões (`Já respondo`, `Em reunião`, `Combinado`, `Pode ligar?`) na revisão pós-almoço.
