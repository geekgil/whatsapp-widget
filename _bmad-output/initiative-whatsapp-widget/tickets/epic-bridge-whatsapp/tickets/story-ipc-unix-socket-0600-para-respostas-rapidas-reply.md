---
id: 3
type: story
title: "IPC Unix socket 0600 para respostas rápidas (/reply)"
parent: epic-bridge-whatsapp
covers:
  - E01-REQ-12
  - E01-REQ-13
okrs:
  - OKR-2
  - OKR-3
invariants:
  - INV-1
  - INV-2
  - INV-8
context:
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
  - _bmad-output/research/phonebox-baileys-integracao.md
after:
  - 1
  - 2
refined: false
hitl: false
risk: high
---

# IPC Unix socket 0600 para respostas rápidas (/reply)

## Description

Adiciona à bridge um servidor HTTP sobre Unix domain socket (`$XDG_RUNTIME_DIR/phonebox-wpp/bridge.sock`, fallback em `$XDG_STATE_HOME/phonebox-wpp/bridge.sock`, modo `0600`, removendo socket órfão no startup) atendendo apenas `POST /reply`, garantindo entrega ao `jid` exato via `chatId` estável e zero colisão com a porta `8766` do PhoneBox.

## Requirements

- **E01-REQ-12 (OKR-2) — Unix socket `/reply`:** WHEN `POST /reply` arrives on `bridge.sock` with valid `{ chatId, replyId }`, the bridge shall send the reply text and push updated state.
- **E01-REQ-13 (OKR-2, OKR-3) — Rejeição segura `/reply`:** IF `chatId` is missing or `replyId` is unknown or socket disconnected, THEN `/reply` shall return `404`/`400`/`503` without sending.

## Invariants & Boundaries

- Binding invariants: `INV-1` (`chatId` monotônico), `INV-2` (zero listener TCP na porta `8766`, socket `0600`), `INV-8` (envio apenas sob comando explícito).
- Must not change: corpos JSON maiores que `1 KiB` ou rotas diferentes de `POST /reply` são rejeitados (`413`/`404`).

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E01-REQ-12 | Nova mensagem de *Maria* (`chatId=2`) chega antes de `POST /reply { chatId: 1, replyId: 1 }` | `sendMessage` chamado com o `jid` de *João* (`chatId=1`), `unread=false`, HTTP `200 { ok: true }` | Teste integrado de corrida |
| E01-REQ-13 | `POST /reply { chatId: 999, replyId: 1 }` | HTTP `404 { ok: false, code: "NO_CHAT" }`, `sendMessage` não chamado | Teste negativo |
| E01-REQ-13 | `POST /reply { chatId: 1, replyId: 99 }` ou JSON inválido | HTTP `400 { ok: false, code: "BAD_REPLY" \| "BAD_REQUEST" }` | Teste negativo |
| E01-REQ-13 | Bridge em `reconnecting` | HTTP `503 { ok: false, code: "DISCONNECTED" }` | Teste negativo |
| INV-2 | Inspecionar permissões de `bridge.sock` | Modo `0600`; nenhuma porta TCP aberta pela bridge | `stat` + teste automatizado |

Verify: Rodar `npm test` incluindo o teste de corrida sobre Unix socket real em pasta temporária e confirmar `stat` `0600` e zero listeners TCP.

## References

- parent — `_bmad-output/initiative-whatsapp-widget/tickets/epic-bridge-whatsapp/epic-bridge-whatsapp.md`, section Requirements
- architecture — `_bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md`, section Invariants and decisions (`AD-3`, `AD-4`)
