---
type: epic
title: "Dispatcher de Ações e Operação Linux (systemd --user)"
parent: initiative-whatsapp-widget
covers:
  - CAP-3
okrs:
  - OKR-2
  - OKR-3
invariants:
  - INV-1
  - INV-2
  - INV-3
  - INV-6
  - INV-8
sources:
  - _bmad-output/research/phonebox-baileys-integracao.md
  - _bmad-output/initiative-whatsapp-widget/prd-whatsapp-widget/prd-whatsapp-widget.md
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
companions:
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
after:
  - epic-bridge-whatsapp
refined: true
risk: medium
---

# Dispatcher de Ações e Operação Linux (systemd --user)

## Description

Implementa o CLI `bin/wpp-action.mjs` acionado pelos shortcuts `abrir-wpp` e `responder-wpp` do PhoneBox (com `cmd` e `args` separados, `UseShellExecute = false`), além dos artefatos operacionais em `ops/`: template de unit `systemd --user` com caminho real do `node`, snippet de configuração para `~/.config/PhoneBox/config.json` e script de instalação idempotente.

## Outcome

O usuário consegue acionar abrir conversa e responder rápido a partir do painel PhoneBox com validação segura de URL/ID e manter a bridge rodando automaticamente no login Linux sem conflito com a porta `8766`.

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Stories |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-2 | Dispatch preciso de `abrir-wpp` e `responder-wpp` | Script Python sem validação | `100%` dos casos testados | Rejeição limpa de `chatId` ausente/inválido | Notificação opcional via `/api/notify` | Testes CLI e integração com Unix socket | `S1` |
| OKR-3 | Operação automática Linux | Manual `/usr/bin/node` | Unit `systemd --user` ativa | Setup idempotente validado | Diagnóstico de `DISPLAY`/`xdg-open` | Execução de `ops/install.sh` e `systemctl --user` | `S2` |

## Invariants

- **INV-1 — Destinatário estável:** The dispatcher shall look up chats strictly by persistent monotonic `chatId`.
- **INV-2 — Sem porta `8766`:** The dispatcher shall communicate with the bridge solely via the `0600` Unix domain socket.
- **INV-3 — Isolamento XDG:** The install script shall create `$XDG_STATE_HOME/phonebox-wpp/` with mode `0700` outside `/tmp` and Git.
- **INV-6 — Validação de URL:** IF `abrir-wpp` receives no valid E.164 phone, THEN the dispatcher shall open `https://web.whatsapp.com/` instead of raw LIDs.
- **INV-8 — Ação humana:** The dispatcher shall reject malformed, negative, or out-of-range numeric arguments with non-zero exit code.

## Requirements

- **E03-REQ-01 — Comando `open` seguro:** WHEN `wpp-action.mjs open <chatId>` runs for an existing chat with valid E.164 phone, it shall spawn `xdg-open` with `https://web.whatsapp.com/send?phone=<phone>`.
- **E03-REQ-02 — Fallback `@lid` sem telefone:** IF `wpp-action.mjs open <chatId>` finds a chat without valid E.164 phone, THEN it shall open `https://web.whatsapp.com/` safely.
- **E03-REQ-03 (OKR-2) — Comando `reply` via socket:** WHEN `wpp-action.mjs reply <encoded>` runs, it shall decode `chatId`/`replyId` and send `POST /reply` over `bridge.sock` with timeout.
- **E03-REQ-04 — Falha segura de CLI:** IF arguments are invalid, `chatId` is missing, or the socket is unreachable, THEN `wpp-action.mjs` shall exit non-zero and log without PII.
- **E03-REQ-05 — Snippet PhoneBox correto:** `ops/phonebox-shortcuts.json` shall define `abrir-wpp` and `responder-wpp` with hyphenated IDs, separate `cmd`/`args`, and unquoted `{value}`.
- **E03-REQ-06 (OKR-3) — Unit `systemd --user` e Node real:** `ops/install.sh` shall render `phonebox-wpp.service` using the resolved absolute `node` binary path, never hardcoded `/usr/bin/node`.
- **E03-REQ-07 — Instalação idempotente e checagem gráfica:** WHEN `ops/install.sh` runs repeatedly, it shall ensure `0700` XDG folders, warn if graphical env vars are missing, and avoid overwriting `config.json`.

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** | CLI `bin/wpp-action.mjs` (`open` / `reply`), validação E.164/LID e testes de ponta a ponta | `E03-REQ-01`, `E03-REQ-02`, `E03-REQ-03`, `E03-REQ-04` | `INV-1`, `INV-2`, `INV-6`, `INV-8` | `OKR-2`, `OKR-3` |
| **S2** | Snippet `config.json`, unit `systemd --user` e `ops/install.sh` idempotente | `E03-REQ-05`, `E03-REQ-06`, `E03-REQ-07` | `INV-2`, `INV-3` | `OKR-3` |

## Done when

- `bin/wpp-action.mjs open <chatId>` e `reply <encoded>` passam todos os testes positivos e negativos (incluindo fallback `@lid` e socket ausente).
- `ops/phonebox-shortcuts.json` respeita `Config.Slug()` e `ShortcutValues.cs` (IDs com hífen, `cmd`/`args` separados, `{value}` isolado).
- `ops/install.sh` gera a unit `systemd --user` com o caminho real do `node` (ex.: `nvm`) e permissões `0700`, sem tocar no `config.json` existente do usuário.

## Boundaries

- Non-goal: editar automaticamente `~/.config/PhoneBox/config.json` do usuário (apenas gerar snippet pronto).
- Non-goal: daemon de notificação independente fora do PhoneBox.

## References

- parent — `_bmad-output/initiative-whatsapp-widget/initiative-whatsapp-widget.md`, section Capabilities
- research — `_bmad-output/research/phonebox-baileys-integracao.md`, seção 2.4 e seção 3
- architecture — `_bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md`, seção Invariants and decisions

## Notes

- Decision: **OQ-1 (2026-12-21):** runtime única Node.js ESM (`bin/wpp-action.mjs`).
- Decision: **OQ-3 (2026-12-21):** enviar `POST /api/notify` no PhoneBox **apenas em falhas** de ação.
