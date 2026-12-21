---
id: 2
type: story
title: "Bridge Baileys v7 com QR, LID/PN, backoff e push PhoneBox"
parent: epic-bridge-whatsapp
covers:
  - E01-REQ-05
  - E01-REQ-06
  - E01-REQ-07
  - E01-REQ-08
  - E01-REQ-09
  - E01-REQ-10
  - E01-REQ-11
okrs:
  - OKR-1
  - OKR-3
invariants:
  - INV-1
  - INV-3
  - INV-5
  - INV-7
  - INV-8
context:
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
  - _bmad-output/research/phonebox-baileys-integracao.md
after:
  - 1
refined: false
hitl: true
risk: high
---

# Bridge Baileys v7 com QR, LID/PN, backoff e push PhoneBox

## Description

Implementa `src/bridge.mjs` conectando à conta pessoal do WhatsApp via `@whiskeysockets/baileys >= 7.2.4` com QR code manual no terminal (primeira execução humana `hitl: true`), backoff exponencial, suporte a `@s.whatsapp.net` e `@lid`, atualização `fromMe` e push contínuo para `POST /api/push/whatsapp_recentes` com telemetria estruturada sem PII.

## Requirements

- **E01-REQ-05 — Conexão Baileys v7 e QR:** WHEN no valid session exists, the bridge shall emit `qr_required`, render QR via `qrcode-terminal`, and never call deprecated `printQRInTerminal`.
- **E01-REQ-06 — Backoff e logout:** IF Baileys disconnects without `DisconnectReason.loggedOut`, THEN the bridge shall emit `reconnecting` and retry with exponential backoff up to `60 s`.
- **E01-REQ-07 — Sessão revogada:** IF Baileys disconnects with `DisconnectReason.loggedOut`, THEN the bridge shall emit `logged_out` and stop automatic reconnection.
- **E01-REQ-08 — Suporte PN/LID/Grupos:** WHEN `messages.upsert` fires with `type: "notify"`, the bridge shall accept `@s.whatsapp.net`, `@lid`, and `@g.us` chats and ignore broadcasts and newsletters.
- **E01-REQ-09 — Limpeza por `fromMe`:** WHEN an outbound `fromMe` message arrives for a tracked chat, the bridge shall update `lastMessage` and set `unread` to `false`.
- **E01-REQ-10 — Push enxuto ao PhoneBox:** WHEN state or connection status changes, the bridge shall POST `{ status, updatedAt, items }` under `64 KiB` to `/api/push/whatsapp_recentes`.
- **E01-REQ-11 (OKR-1) — Telemetria de latência:** WHEN a push completes, the logger shall record `event`, `status`, `latencyMs`, and `payloadBytes` without message text or phone numbers.

## Invariants & Boundaries

- Binding invariants: `INV-1`, `INV-3` (`auth/` dentro de `$XDG_STATE_HOME/phonebox-wpp/auth`, `0700`), `INV-5`, `INV-7` (`< 64 KiB`), `INV-8` (sem ACKs automáticos extras).
- Must not change: falhas temporárias de `POST /api/push/whatsapp_recentes` (ex.: PhoneBox reiniciando) nunca derrubam o processo da bridge.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E01-REQ-05 | `connection.update` com `{ qr: "..." }` | Push publica `status: "qr_required"`; QR renderizado via `qrcode-terminal` | Teste unitário / execução manual `hitl` |
| E01-REQ-06 | `connection: "close"` código `500` | Push `status: "reconnecting"`; atrasos crescem exponencialmente até `<= 60 s` | Teste unitário com mock |
| E01-REQ-07 | `connection: "close"` com `DisconnectReason.loggedOut` | Push `status: "logged_out"`; nenhum retry agendado | Teste unitário com mock |
| E01-REQ-08 | Mensagens `@s.whatsapp.net`, `@lid`, `@g.us`, `status@broadcast`, `@newsletter` | As três primeiras entram em `state.json` (`isGroup: true` e nome via `groupMetadata` para `@g.us`; `phone` via `remoteJidAlt` em chats pessoais); broadcasts/newsletters ignorados | Teste unitário |
| E01-REQ-09 | Mensagem `fromMe: true` para chat já rastreado | `lastMessage` inicia com `Você: ` e `unread === false` | Teste unitário |
| E01-REQ-10/11 | 15 chats com textos de 500 chars cada | Payload truncado `< 16 KiB` (`< 64 KiB`); log contém `latencyMs` e `payloadBytes`, sem PII | Teste integrado com servidor mock |

Verify: Subir `npm start` em terminal, escanear QR (`hitl`), enviar uma mensagem 1:1 para a própria conta e confirmar `GET http://127.0.0.1:8765/api/push/whatsapp_recentes` retornando `status: "connected"` e o item com `chatId >= 1`.

## References

- parent — `_bmad-output/initiative-whatsapp-widget/tickets/epic-bridge-whatsapp/epic-bridge-whatsapp.md`, section Requirements
- architecture — `_bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md`, section Invariants and decisions (`AD-1`, `AD-2`, `AD-7`)
- research — `_bmad-output/research/phonebox-baileys-integracao.md`, seção 2.3 e seção 3
