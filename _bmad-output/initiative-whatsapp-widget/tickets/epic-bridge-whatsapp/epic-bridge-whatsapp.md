---
type: epic
title: "Bridge WhatsApp Baileys v7 e Push para o PhoneBox"
parent: initiative-whatsapp-widget
covers:
  - CAP-1
okrs:
  - OKR-1
  - OKR-2
  - OKR-3
invariants:
  - INV-1
  - INV-2
  - INV-3
  - INV-5
  - INV-7
  - INV-8
sources:
  - _bmad-output/research/phonebox-baileys-integracao.md
  - _bmad-output/initiative-whatsapp-widget/prd-whatsapp-widget/prd-whatsapp-widget.md
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
companions:
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
after: []
refined: true
risk: high
---

# Bridge WhatsApp Baileys v7 e Push para o PhoneBox

## Description

Constrói o núcleo compartilhado (`config`, `codec`, `state`) e o serviço contínuo `src/bridge.mjs` em Node.js 20+ ESM usando `@whiskeysockets/baileys >= 7.2.4`. Gerencia sessão e estado privados em XDG (`0700`/`0600`), resolve conversas 1:1 tanto em `@s.whatsapp.net` quanto em `@lid`, envia respostas via Unix socket (`0600`) e publica o estado e as últimas 15 conversas em `POST /api/push/whatsapp_recentes`.

## Outcome

A bridge local mantém a sessão do WhatsApp ativa e segura no Linux, publicando conversas 1:1 e status de conexão no PhoneBox em até 3 s (`Good: <= 1,5 s`) com `chatId` estável.

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Stories |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-1 | Latência bridge → push PhoneBox | Manual | `<= 3 s` (p95) | `<= 1,5 s` (p95) | `<= 800 ms` (p95) | Log estruturado `pino` (`latencyMs`, `payloadBytes`) | `S2` |
| OKR-2 | Integridade de destinatário sob corrida | Falha posicional | `100%` | `100%` + `NO_CHAT` | `100%` + atualização imediata | Testes de `codec`, `state` e socket `/reply` | `S1`, `S3` |
| OKR-3 | Reconexão e higiene local | Sem serviço | Checks `0700`/`0600` e sem `8766` | Backoff `< 60 s` | Zero vazamento PII em logs | Testes automatizados e execução real | `S1`, `S2`, `S3` |

## Invariants

- **INV-1 — Destinatário estável:** The bridge shall assign every 1:1 conversation a persistent monotonic integer `chatId` (`1..9_999_999`).
- **INV-2 — IPC Unix socket:** The bridge shall bind internal `/reply` commands only to a `0600` Unix domain socket, never TCP `8766`.
- **INV-3 — Isolamento XDG:** The bridge shall store auth state and `state.json` atomically inside `$XDG_STATE_HOME/phonebox-wpp/` (`0700` dir, `0600` files).
- **INV-5 — Baileys v7 ESM:** The package shall run `@whiskeysockets/baileys >= 7.2.4` in ESM mode on Node.js `>= 20`.
- **INV-7 — Limite payload:** The bridge shall keep the JSON body posted to `/api/push/whatsapp_recentes` strictly below `64 KiB`.
- **INV-8 — Ação humana:** The bridge shall send WhatsApp messages only from explicit `/reply` commands without enabling delivery ACKs.

## Requirements

- **E01-REQ-01 (OKR-2) — Núcleo compartilhado e codec:** WHEN `encodeReply` or `decodeReply` executes, the module shall map `chatId * 100 + replyId` deterministically and reject out-of-range inputs.
- **E01-REQ-02 (OKR-3) — Persistência atômica XDG:** WHEN `saveState` writes `state.json`, the store shall create `$XDG_STATE_HOME/phonebox-wpp/` (`0700`) and replace `state.json` atomically with mode `0600`.
- **E01-REQ-03 — Alocação monotônica:** WHEN a new 1:1 chat enters the queue, the store shall assign a never-reused `chatId` and keep at most 15 chats.
- **E01-REQ-04 — Falha de estado corrompido:** IF `state.json` contains invalid JSON, THEN the store shall back up the corrupt file and initialize an empty state safely.
- **E01-REQ-05 — Conexão Baileys v7 e QR:** WHEN no valid session exists, the bridge shall emit `qr_required`, render QR via `qrcode-terminal`, and never call deprecated `printQRInTerminal`.
- **E01-REQ-06 — Backoff e logout:** IF Baileys disconnects without `DisconnectReason.loggedOut`, THEN the bridge shall emit `reconnecting` and retry with exponential backoff up to `60 s`.
- **E01-REQ-07 — Sessão revogada:** IF Baileys disconnects with `DisconnectReason.loggedOut`, THEN the bridge shall emit `logged_out` and stop automatic reconnection.
- **E01-REQ-08 — Suporte PN/LID/Grupos:** WHEN `messages.upsert` fires with `type: "notify"`, the bridge shall accept `@s.whatsapp.net`, `@lid`, and `@g.us` chats and ignore broadcasts and newsletters.
- **E01-REQ-09 — Limpeza por `fromMe`:** WHEN an outbound `fromMe` message arrives for a tracked chat, the bridge shall update `lastMessage` and set `unread` to `false`.
- **E01-REQ-10 — Push enxuto ao PhoneBox:** WHEN state or connection status changes, the bridge shall POST `{ status, updatedAt, items }` under `64 KiB` to `/api/push/whatsapp_recentes`.
- **E01-REQ-11 (OKR-1) — Telemetria de latência:** WHEN a push completes, the logger shall record `event`, `status`, `latencyMs`, and `payloadBytes` without message text or phone numbers.
- **E01-REQ-12 (OKR-2) — Unix socket `/reply`:** WHEN `POST /reply` arrives on `bridge.sock` with valid `{ chatId, replyId }`, the bridge shall send the reply text and push updated state.
- **E01-REQ-13 (OKR-2, OKR-3) — Rejeição segura `/reply`:** IF `chatId` is missing or `replyId` is unknown or socket disconnected, THEN `/reply` shall return `404`/`400`/`503` without sending.

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** | Fundação ESM, codec numérico e store atômico `chatId` em XDG com testes | `E01-REQ-01`, `E01-REQ-02`, `E01-REQ-03`, `E01-REQ-04` | `INV-1`, `INV-3`, `INV-5` | `OKR-2`, `OKR-3` |
| **S2** | Bridge Baileys v7 com QR, backoff, resolução PN/LID, `fromMe` e push PhoneBox | `E01-REQ-05`, `E01-REQ-06`, `E01-REQ-07`, `E01-REQ-08`, `E01-REQ-09`, `E01-REQ-10`, `E01-REQ-11` | `INV-1`, `INV-3`, `INV-5`, `INV-7`, `INV-8` | `OKR-1`, `OKR-3` |
| **S3** | Servidor IPC Unix socket `0600` (`POST /reply`) com validação e testes de corrida | `E01-REQ-12`, `E01-REQ-13` | `INV-1`, `INV-2`, `INV-8` | `OKR-2`, `OKR-3` |

## Done when

- `node --test` executa verde cobrindo `codec`, `state`, truncamento `< 64 KiB` e `/reply` via Unix socket com corrida simulada (`OKR-2`).
- Pareamento manual gera QR no terminal sem `printQRInTerminal`, persiste `auth/` em `~/.local/state/phonebox-wpp/auth` (`0700`/`0600`) e publica `whatsapp_recentes` (`OKR-1`, `INV-3`, `INV-5`).
- Nenhuma porta TCP `8766` é aberta (`INV-2`) e nenhum log contém texto de mensagem ou telefone completo (`OKR-3`).

## Boundaries

- Non-goal: interface HTML do widget (dono: `epic-widget-painel`).
- Non-goal: CLI `bin/wpp-action.mjs` e serviço `systemd --user` (dono: `epic-acoes-e-operacao-linux`).
- Non-goal: código de pareamento de 8 dígitos, status/broadcasts e canais `@newsletter`.

## References

- parent — `_bmad-output/initiative-whatsapp-widget/initiative-whatsapp-widget.md`, section Capabilities
- research — `_bmad-output/research/phonebox-baileys-integracao.md`, seção 2 e seção 3
- architecture — `_bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md`, seção Invariants and decisions

## Notes

- Decision: Baileys fixado em `>= 7.2.4` por vulnerabilidade `GHSA-gr39-hf76-ppfv` em `<= 7.2.1` [2026-12-21, headless].
- Assumption: previews truncados em 140 chars e nomes em 64 chars (`AD-7`).
