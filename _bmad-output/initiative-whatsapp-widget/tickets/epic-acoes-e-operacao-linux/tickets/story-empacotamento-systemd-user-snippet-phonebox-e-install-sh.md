---
id: 2
type: story
title: "Empacotamento systemd --user, snippet PhoneBox e install.sh"
parent: epic-acoes-e-operacao-linux
covers:
  - E03-REQ-05
  - E03-REQ-06
  - E03-REQ-07
okrs:
  - OKR-3
invariants:
  - INV-2
  - INV-3
context:
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
  - _bmad-output/research/phonebox-baileys-integracao.md
after:
  - 1
refined: false
hitl: true
risk: low
---

# Empacotamento systemd --user, snippet PhoneBox e install.sh

## Description

Entrega os artefatos de operação Linux em `ops/`: `phonebox-shortcuts.json` (com IDs hifenizados, `cmd`/`args` separados e `{value}` isolado sem aspas), `phonebox-wpp.service.tpl` e `install.sh` idempotente que resolve o caminho absoluto real de `node` (inclusive sob `nvm`), cria diretórios XDG `0700` e orienta a ativação manual (`hitl: true`) sem tocar no `config.json` do usuário.

## Requirements

- **E03-REQ-05 — Snippet PhoneBox correto:** `ops/phonebox-shortcuts.json` shall define `abrir-wpp` and `responder-wpp` with hyphenated IDs, separate `cmd`/`args`, and unquoted `{value}`.
- **E03-REQ-06 (OKR-3) — Unit `systemd --user` e Node real:** `ops/install.sh` shall render `phonebox-wpp.service` using the resolved absolute `node` binary path, never hardcoded `/usr/bin/node`.
- **E03-REQ-07 — Instalação idempotente e checagem gráfica:** WHEN `ops/install.sh` runs repeatedly, it shall ensure `0700` XDG folders, warn if graphical env vars are missing, and avoid overwriting `config.json`.

## Invariants & Boundaries

- Binding invariants: `INV-2` (sem menção/uso de porta `8766`), `INV-3` (diretórios XDG `0700`).
- Must not change: nunca editar automaticamente `~/.config/PhoneBox/config.json`.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E03-REQ-05 | Parsing JSON de `ops/phonebox-shortcuts.json` | Contém `abrir-wpp` (`min: 1, max: 9999999`) e `responder-wpp` (`min: 101, max: 999999999`); `{value}` isolado sem aspas | Teste automatizado / revisão |
| E03-REQ-06 | `ops/install.sh` com `XDG_CONFIG_HOME`/`XDG_STATE_HOME` temporários | `ExecStart` aponta para `command -v node` real (ex.: nvm) | Execução em sandbox |
| E03-REQ-07 | Rodar `ops/install.sh` duas vezes seguidas | Mesma unit íntegra, pasta estado `0700`, `config.json` intocado | Execução repetida |

Verify: Após primeiro pareamento QR (`E01-S2`), ativar `systemctl --user enable --now phonebox-wpp.service` (`hitl`), verificar `systemctl --user status phonebox-wpp.service` ativo e testar abertura/resposta real pelo celular no PhoneBox.

## References

- parent — `_bmad-output/initiative-whatsapp-widget/tickets/epic-acoes-e-operacao-linux/epic-acoes-e-operacao-linux.md`, section Requirements
- architecture — `_bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md`, section Structural seed and operations (`AD-5`, `AD-7`)
- research — `_bmad-output/research/phonebox-baileys-integracao.md`, seção 2.4 e seção 3
