---
type: initiative
title: "WhatsApp Widget para PhoneBox"
okrs:
  - OKR-1
  - OKR-2
  - OKR-3
sources:
  - plano-whatsapp-widget.md
  - _bmad-output/research/phonebox-baileys-integracao.md
  - _bmad-output/initiative-whatsapp-widget/prd-whatsapp-widget/prd-whatsapp-widget.md
companions:
  - _bmad-output/initiative-whatsapp-widget/brief-whatsapp-widget/brief-whatsapp-widget.md
  - _bmad-output/initiative-whatsapp-widget/prd-whatsapp-widget/prd-whatsapp-widget.md
  - _bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/ux-quick-whatsapp-widget.md
  - _bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
risk: medium
---

# WhatsApp Widget para PhoneBox

## Description

Esta iniciativa entrega um widget **Custom HTML** para o PhoneBox no Linux que exibe até 15 conversas diretas 1:1 do WhatsApp e permite abrir a conversa ou enviar respostas rápidas com um toque pelo celular, corrigindo todas as 11 divergências identificadas contra `ersinkoc/phonebox` e `@whiskeysockets/baileys` v7.2.4.

## Outcome

Gileade tria mensagens diretas 1:1 do WhatsApp e responde avisos rápidos com 1 toque no painel PhoneBox, sem trocar de janela e com `0%` de erros de destinatário.

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Children |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-1 | Latência ponta a ponta bridge → push PhoneBox | Manual (sem widget) | `<= 3 s` (p95) | `<= 1,5 s` (p95) | `<= 800 ms` (p95) | Log estruturado `pino` (`receivedAt` vs `pushedAt`, sem PII) | `E01`, `E02` |
| OKR-2 | Respostas rápidas entregues ao destinatário exato sob corrida | Rascunho falha sob `unshift` | `100%` em teste de corrida | `100%` + rejeição `NO_CHAT` de IDs expirados | `100%` + feedback visual no card | Testes de codec/bridge simulando chegada concorrente | `E01`, `E02`, `E03` |
| OKR-3 | Confiabilidade `systemd --user` e higiene de segurança local | Sem serviço | Serviço ativo, backoff e checks `0700`/`0600`/sem `8766`/sem `innerHTML` | Recuperação `< 60 s` e `0` erros não tratados em 7 dias | Setup idempotente validado em máquina limpa | `systemctl --user`, `node --test` e `/ponytail-review` | `E01`, `E02`, `E03` |

## Capabilities

| ID | Capability / Workstream | Owning Children | OKRs Moved |
| --- | --- | --- | --- |
| CAP-1 | Bridge WhatsApp Baileys v7 segura, estável e sincronizada via push | `E01` (`epic-bridge-whatsapp`) | `OKR-1`, `OKR-2`, `OKR-3` |
| CAP-2 | Widget Custom HTML escuro, seguro contra XSS e focado em triagem rápida | `E02` (`epic-widget-painel`) | `OKR-1`, `OKR-2`, `OKR-3` |
| CAP-3 | Ações (`abrir-wpp`/`responder-wpp`), IPC via Unix socket e serviço `systemd --user` | `E03` (`epic-acoes-e-operacao-linux`) | `OKR-2`, `OKR-3` |
| CAP-4 | Sugestões contextuais sob demanda (3 opções) via adaptador agnóstico a LLM | `E04` (`epic-sugestoes-llm`) | `OKR-1`, `OKR-2`, `OKR-3` |

## Invariants

- **INV-1 — Destinatário estável:** The bridge and action dispatcher shall identify every conversation with a persistent monotonic integer `chatId` (never a positional array index).
- **INV-2 — Sem colisão de porta e IPC local:** The bridge shall accept internal action commands only through a `0600` Unix domain socket (never TCP port `8766`).
- **INV-3 — Isolamento e privacidade XDG:** The bridge shall store auth state and previews atomically inside `$XDG_STATE_HOME/phonebox-wpp/` (`0700` dir, `0600` files).
- **INV-4 — Renderização sem XSS:** The widget shall build all dynamic chat content using `document.createElement` and `textContent`, never `innerHTML` with external message data.
- **INV-5 — Segurança da dependência Baileys:** The project shall depend on `@whiskeysockets/baileys >= 7.2.4` in ESM mode (`"type": "module"`) on Node.js `>= 20`.
- **INV-6 — Validação de URL:** IF `abrir-wpp` receives no valid E.164 phone, THEN the dispatcher shall open `https://web.whatsapp.com/` instead of raw LIDs.
- **INV-7 — Limite de payload do PhoneBox:** The bridge shall keep the JSON body posted to `/api/push/whatsapp_recentes` strictly below `64 KiB` (`PushStore.MaxBytes`).
- **INV-8 — Ação humana e sem flood:** The bridge shall send outbound messages only from manual `responder-wpp` taps, without automatic delivery ACKs.

## Done when

- Os 3 épicos (`E01`, `E02`, `E03`) concluem suas stories com `node --test` verde e `/ponytail-review` sem bloqueadores.
- Nova mensagem direta 1:1 (`@s.whatsapp.net` ou `@lid`) aparece no widget PhoneBox em `<= 3 s` (`OKR-1` Passable, meta `<= 1,5 s`).
- Teste automatizado de corrida comprova `100%` das respostas rápidas enviadas ao `chatId` original (`OKR-2`, `INV-1`).
- Serviço `systemd --user` roda continuamente com permissões `0700`/`0600`, zero uso da porta `8766` e zero `innerHTML` no widget (`OKR-3`, `INV-2..4`).

## Boundaries

- Non-goal: status/broadcasts (`status@broadcast`) e canais (`@newsletter`).
- Non-goal: texto livre pelo celular, download de mídia inline, bots/respostas automáticas ou LLM.
- Non-goal: empacotamento como plugin nativo estágio 2 do PhoneBox.

## References

- research — `_bmad-output/research/phonebox-baileys-integracao.md`, seção 1–4
- brief — `_bmad-output/initiative-whatsapp-widget/brief-whatsapp-widget/brief-whatsapp-widget.md`, seção Executive summary
- prd — `_bmad-output/initiative-whatsapp-widget/prd-whatsapp-widget/prd-whatsapp-widget.md`, seção Capabilities Matrix
- design — `_bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md`, todas as seções
- architecture — `_bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md`, seção Invariants and decisions

## Notes

- Decision: **OQ-1 (2026-12-21):** runtime única Node.js ESM para `bin/wpp-action.mjs` (substituindo Python).
- Decision: **OQ-2 (2026-12-21):** 4 respostas rápidas padrão atualizadas para `1: "já te respondo"`, `2: "to em reunião agr, já retorno"`, `3: "ok, fechou"`, `4: "Me liga pfvr"`. Como o widget Custom HTML do PhoneBox (`widgets.json:54`) não aceita campos customizados na UI de configurações, a edição fica em `~/.config/phonebox-wpp/replies.json` (lido pela bridge e enviado em `data.quickReplies` para renderização dinâmica no widget).
- Decision: **OQ-3 (2026-12-21):** ativar `POST http://127.0.0.1:8765/api/notify` no PhoneBox **apenas em caso de falha** (`wpp-action.mjs` / `bridge.mjs`).
- Decision: **OQ-4 (2026-12-21):** código de pareamento de 8 dígitos adiado para v2 (manter QR Code no terminal na v1).
- Decision: adotar licença `MITNC-1.0` (`LICENSE`) conforme escolha do autor [2026-12-21].
- Decision: incluir `E04` (`epic-sugestoes-llm`) com sugestões sob demanda agnósticas a provedor LLM via `replyId 90..93` [2026-12-21].
- Decision: **Grupos liberados na v1 (2026-12-21):** aceitar totalmente grupos (`@g.us`) com a mesma prioridade de chats pessoais (`AD-2`), exibindo nome do grupo (`groupMetadata` em cache) e remetente na prévia; `abrir-wpp` usa fallback `https://web.whatsapp.com/`.
- Reminder: lembrar o usuário de rodar `bmad-project-context` assim que a Story `1.1` criar `package.json`, `src/` e `tests/` (antes de escalar para `1.2`–`4.2`).
- Decision: adotar Node.js 20+ ESM e `@whiskeysockets/baileys >= 7.2.4` por segurança (`GHSA-gr39-hf76-ppfv`) [2026-12-21, headless].
