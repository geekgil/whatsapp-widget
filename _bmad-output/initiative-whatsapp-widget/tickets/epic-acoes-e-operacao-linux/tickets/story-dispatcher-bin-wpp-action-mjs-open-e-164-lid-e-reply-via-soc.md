---
id: 1
type: story
title: "Dispatcher bin/wpp-action.mjs (open E.164/LID e reply via socket)"
parent: epic-acoes-e-operacao-linux
covers:
  - E03-REQ-01
  - E03-REQ-02
  - E03-REQ-03
  - E03-REQ-04
okrs:
  - OKR-2
  - OKR-3
invariants:
  - INV-1
  - INV-2
  - INV-6
  - INV-8
context:
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
  - _bmad-output/research/phonebox-baileys-integracao.md
after:
  - "1.3"
refined: false
hitl: false
risk: medium
---

# Dispatcher bin/wpp-action.mjs (open E.164/LID e reply via socket)

## Description

Implementa `bin/wpp-action.mjs` em Node.js ESM puro (zero dependências extras) reutilizando `src/config.mjs`, `src/codec.mjs` e `src/state.mjs` para executar `open <chatId>` (validando E.164 com fallback seguro para `@lid`) e `reply <encoded>` via Unix socket `0600` com timeout curto.

## Requirements

- **E03-REQ-01 — Comando `open` seguro:** WHEN `wpp-action.mjs open <chatId>` runs for an existing chat with valid E.164 phone, it shall spawn `xdg-open` with `https://web.whatsapp.com/send?phone=<phone>`.
- **E03-REQ-02 — Fallback `@lid` sem telefone:** IF `wpp-action.mjs open <chatId>` finds a chat without valid E.164 phone, THEN it shall open `https://web.whatsapp.com/` safely.
- **E03-REQ-03 (OKR-2) — Comando `reply` via socket:** WHEN `wpp-action.mjs reply <encoded>` runs, it shall decode `chatId`/`replyId` and send `POST /reply` over `bridge.sock` with timeout.
- **E03-REQ-04 — Falha segura de CLI:** IF arguments are invalid, `chatId` is missing, or the socket is unreachable, THEN `wpp-action.mjs` shall exit non-zero and log without PII.

## Invariants & Boundaries

- Binding invariants: `INV-1`, `INV-2`, `INV-6`, `INV-8`.
- Must not change: nunca usar shell (`exec`), apenas `spawn('xdg-open', [url], { detached: true, stdio: 'ignore' })` com `url` validada.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E03-REQ-01 | `open 12` com `phone: "5511999999999"` | `xdg-open` chamado com `https://web.whatsapp.com/send?phone=5511999999999`, exit `0` | Teste com stub `PATH` |
| E03-REQ-02 | `open 13` com `jid: "12345@lid"` e `phone: null` | `xdg-open` chamado com `https://web.whatsapp.com/`, exit `0` | Teste com stub `PATH` |
| E03-REQ-03 | `reply 1201` com `bridge.sock` mock ativo | Payload `{ chatId: 12, replyId: 1 }` recebido; exit `0` | Teste integrado |
| E03-REQ-04 | `reply abc`, `open -1`, `open 999`, ou socket ausente | Exit code `!== 0`; stderr conciso sem telefone nem texto de mensagem | Teste negativo |

Verify: Executar `npm test` cobrindo `tests/action.test.mjs` com `xdg-open` stubado e Unix socket temporário.

## References

- parent — `_bmad-output/initiative-whatsapp-widget/tickets/epic-acoes-e-operacao-linux/epic-acoes-e-operacao-linux.md`, section Requirements
- architecture — `_bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md`, section Invariants and decisions (`AD-2`, `AD-4`, `AD-5`, `AD-6`)
- research — `_bmad-output/research/phonebox-baileys-integracao.md`, seção 2.4

## Notes

- Decision: **OQ-1 (2026-12-21):** runtime única Node.js ESM (`bin/wpp-action.mjs`).
- Decision: **OQ-3 (2026-12-21):** enviar `POST http://127.0.0.1:8765/api/notify` no PhoneBox **apenas em caso de falha** (bridge desconectada, `chatId` inexistente ou erro de envio), com fallback silencioso se o PhoneBox não responder.
