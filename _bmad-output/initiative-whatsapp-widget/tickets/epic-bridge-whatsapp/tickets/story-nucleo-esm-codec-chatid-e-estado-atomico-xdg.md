---
id: 1
type: story
title: "Núcleo ESM, codec chatId e estado atômico XDG"
parent: epic-bridge-whatsapp
covers:
  - E01-REQ-01
  - E01-REQ-02
  - E01-REQ-03
  - E01-REQ-04
okrs:
  - OKR-2
  - OKR-3
invariants:
  - INV-1
  - INV-3
  - INV-5
context:
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
  - _bmad-output/research/phonebox-baileys-integracao.md
after: []
refined: false
hitl: false
risk: medium
---

# Núcleo ESM, codec chatId e estado atômico XDG

## Description

Cria o `package.json` ESM (`engines.node >= 20`, `@whiskeysockets/baileys >= 7.2.4`) e os três módulos compartilhados sem dependências externas (`src/config.mjs`, `src/codec.mjs`, `src/state.mjs`), garantindo `chatId` monotônico persistente, codificação numérica segura e armazenamento privado em XDG (`0700`/`0600`) cobertos por `node --test`.

## Requirements

- **E01-REQ-01 (OKR-2) — Núcleo compartilhado e codec:** WHEN `encodeReply` or `decodeReply` executes, the module shall map `chatId * 100 + replyId` deterministically and reject out-of-range inputs.
- **E01-REQ-02 (OKR-3) — Persistência atômica XDG:** WHEN `saveState` writes `state.json`, the store shall create `$XDG_STATE_HOME/phonebox-wpp/` (`0700`) and replace `state.json` atomically with mode `0600`.
- **E01-REQ-03 — Alocação monotônica:** WHEN a new 1:1 chat enters the queue, the store shall assign a never-reused `chatId` and keep at most 15 chats.
- **E01-REQ-04 — Falha de estado corrompido:** IF `state.json` contains invalid JSON, THEN the store shall back up the corrupt file and initialize an empty state safely.

## Invariants & Boundaries

- Binding invariants: `INV-1` (destinatário estável), `INV-3` (isolamento XDG `0700`/`0600`), `INV-5` (Baileys `>= 7.2.4` ESM em Node `>= 20`).
- Must not change: nunca usar `/tmp` nem índice posicional `0..14` como identificador de chat.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E01-REQ-01 | `encodeReply(12, 1)` e `decodeReply(1201)` | `1201` e `{ chatId: 12, replyId: 1 }` | `node --test tests/codec.test.mjs` |
| E01-REQ-01 | `decodeReply(100)`, `decodeReply(-5)`, `decodeReply(1.5)` | Lança erro / retorna `null` sem exceção não tratada | Teste negativo |
| E01-REQ-02 | `saveState` em `$XDG_STATE_HOME` temporário | Diretório `0700`, `state.json` `0600`, sem `.tmp` sobrando | `node --test tests/state.test.mjs` |
| E01-REQ-03 | Inserir 18 conversas distintas | Fila contém 15 mais recentes; `nextChatId === 19` | `node --test tests/state.test.mjs` |
| E01-REQ-04 | `state.json` contendo `{invalid` | Backup criado e estado limpo `{ version: 1, nextChatId: 1, chats: [] }` | Teste negativo |

Verify: Executar `npm test` em diretório limpo com `XDG_STATE_HOME` temporário e confirmar todos os testes de `codec` e `state` verdes.

## References

- parent — `_bmad-output/initiative-whatsapp-widget/tickets/epic-bridge-whatsapp/epic-bridge-whatsapp.md`, section Requirements
- architecture — `_bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md`, section Invariants and decisions (`AD-1`, `AD-3`, `AD-6`)
- research — `_bmad-output/research/phonebox-baileys-integracao.md`, seção 2.5 e seção 3

## Notes

- Assumption: `name` truncado em 64 chars e `lastMessage` truncado em 140 chars no helper de upsert (`AD-7`).
- Decision: `src/config.mjs` carrega `quickReplies` de `~/.config/phonebox-wpp/replies.json` com fallback padrão (`1: já te respondo`, `2: to em reunião agr, já retorno`, `3: ok, fechou`, `4: Me liga pfvr`) (`AD-9`, `OQ-2`).
