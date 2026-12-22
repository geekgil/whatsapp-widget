---
title: 'Bridge Baileys v7 com QR, LID/PN, backoff e push PhoneBox'
type: feature
ticket: 2
created: '2026-12-21'
status: built
baseline_revision: 'b8cd415'
route: full
risk: high
context:
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
  - _bmad-output/research/phonebox-baileys-integracao.md
---

## Intent

**Traces:** E01-REQ-05, E01-REQ-06, E01-REQ-07, E01-REQ-08, E01-REQ-09, E01-REQ-10, E01-REQ-11, INV-1, INV-3, INV-5, INV-7, INV-8, OKR-1, OKR-3

**Problem:** O núcleo compartilhado (`config`, `codec`, `state`) já existe, mas ainda não há o processo contínuo `src/bridge.mjs` que conecta ao WhatsApp via Baileys v7, renderiza QR no terminal sem o depreciado `printQRInTerminal`, reconecta com backoff exponencial seguro, processa mensagens `@s.whatsapp.net`/`@lid`/`@g.us` + `fromMe` e publica o estado enxuto em `POST /api/push/whatsapp_recentes` com telemetria sem PII.

**Approach:** Implementar `src/bridge.mjs` em Node.js 20+ ESM com funções puras testáveis e fábrica `createBridge(options)` com injeção de dependências (`makeWASocket`, `useMultiFileAuthState`, `qrcodeTerminal`, `fetch`, `logger`, `setTimeout`/`clearTimeout`) e carregamento dinâmico das dependências externas apenas na inicialização padrão (`startBridge`).

## Boundaries & Constraints

**Always:**
- `INV-1`: Every tracked conversation uses persistent monotonic `chatId` via `upsertChat` in `src/state.mjs`.
- `INV-3`: `auth/` lives under `$XDG_STATE_HOME/phonebox-wpp/auth` (`0700` dir, `0600` files); `state.json` is saved atomically via `saveState`.
- `INV-5`: `@whiskeysockets/baileys >= 7.2.4` ESM; never pass `printQRInTerminal`; render `qr` from `connection.update` via `qrcode-terminal`.
- `INV-7`: Push payload posted to `/api/push/whatsapp_recentes` is strictly `< 64 KiB` (typical `< 16 KiB` even with 15 chats of 500-char messages).
- `INV-8`: Never send outbound WhatsApp messages or enable delivery ACKs automatically.
- Temporary failures of `POST /api/push/whatsapp_recentes` never crash the bridge process.
- Structured logs (`pino`) record `event`, `status`, `latencyMs`, `payloadBytes`, `chatId` without message text, contact names, or phone numbers.

**Never:**
- Never implement the Unix socket `/reply` server in this story (deferred to Story 1.3).
- Never bind TCP port `8766` or any TCP port.
- Never log raw `jid`, `phone`, `name`, `pushName`, `lastMessage`, or `qr` string.

## Code Map

- `src/bridge.mjs` -- Baileys v7 bridge with pure helpers (`isSupportedChatJid`, `extractMessageText`, `extractPhoneFromJid`, `calculateBackoffMs`, `buildPushPayload`, `serializePushPayload`), `createBridge(options)` factory, and CLI entrypoint (`startBridge()`).
- `tests/bridge.test.mjs` -- Unit and integration tests (with real local `node:http` mock server for PhoneBox push) covering `E01-REQ-05` through `E01-REQ-11`.

## Tasks & Acceptance

- [x] `src/bridge.mjs` -- Implement pure helpers, `createBridge(options)`, connection/QR/backoff/logout lifecycle, PN/LID/Group/`fromMe` message handling, XDG `0700`/`0600` auth enforcement, resilient PhoneBox push `< 64 KiB`, and PII-free structured telemetry.
- [x] `tests/bridge.test.mjs` -- Cover `E01-REQ-05` (QR + no `printQRInTerminal`), `E01-REQ-06` (exponential backoff `<= 60 s`), `E01-REQ-07` (`loggedOut` stops retry), `E01-REQ-08` (PN/LID/Group acceptance + broadcast/newsletter filtering), `E01-REQ-09` (`fromMe` prefix `Você: ` + `unread: false`), `E01-REQ-10/11` (15x500-char payload `< 16 KiB`, mock HTTP server, failure resilience, telemetry with `latencyMs` and `payloadBytes` and zero PII), and stale socket event suppression.
- [x] Run `npm test` and review all edge cases.

## Verification

**Automated:**
- `npm test` (runs `node --test` across `codec.test.mjs`, `state.test.mjs`, `bridge.test.mjs`).

**Manual (`hitl: true`):**
- `npm install && npm start` in terminal, scan QR, send 1:1 message to own account, and confirm `GET http://127.0.0.1:8765/api/push/whatsapp_recentes` returns `status: "connected"` and item with `chatId >= 1`.
