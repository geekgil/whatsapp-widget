---
title: "Architecture Spine — WhatsApp Widget para PhoneBox"
template: arch-spine
label: "Architecture Spine"
version: 1.0.0
category: delivery
status: final
created: "2026-12-21"
updated: "2026-12-21"
mode: freeform
view: offer
sources:
  - plano-whatsapp-widget.md
  - _bmad-output/research/phonebox-baileys-integracao.md
  - _bmad-output/initiative-whatsapp-widget/prd-whatsapp-widget/prd-whatsapp-widget.md
  - _bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md
---

# Architecture Spine — WhatsApp Widget para PhoneBox

## Table of Contents

- [Context and inherited invariants](#context-and-inherited-invariants)
- [Coupling radar](#coupling-radar)
- [Design paradigm and boundaries](#design-paradigm-and-boundaries)
- [AI and probabilistic boundaries](#ai-and-probabilistic-boundaries)
- [Invariants and decisions](#invariants-and-decisions)
- [Consistency conventions](#consistency-conventions)
- [Stack](#stack)
- [Structural seed and operations](#structural-seed-and-operations)
- [Contract index](#contract-index)
- [Capability map](#capability-map)
- [Explicitly deferred decisions](#explicitly-deferred-decisions)
- [Open questions](#open-questions)

## Context and inherited invariants

Esta espinha arquitetural rege a implementação dos épicos `E01`, `E02` e `E03` sob o contrato de produto [prd-whatsapp-widget.md](../prd-whatsapp-widget/prd-whatsapp-widget.md), a pesquisa técnica [phonebox-baileys-integracao.md](../../research/phonebox-baileys-integracao.md) e o contrato de UX [EXPERIENCE.md](../ux-quick-whatsapp-widget/EXPERIENCE.md).

**OKRs herdados (limiares numéricos):**
- `OKR-1`: latência bridge → push PhoneBox `<= 3 s` (Passable) / `<= 1,5 s` (Good) / `<= 800 ms` (Excellent).
- `OKR-2`: `100%` de respostas entregues ao destinatário exato sob corrida de chegada de mensagens (Passable/Good), rejeitando IDs expirados com `NO_CHAT`.
- `OKR-3`: operação via `systemd --user`, recuperação `< 60 s` (Good), zero exposição de sessão/estado em `/tmp` ou Git, zero conflito com porta `8766` e zero `innerHTML` no widget.

**Invariantes herdadas:** `INV-1` (`chatId` monotônico), `INV-2` (Unix socket `0600`, sem porta `8766`), `INV-3` (XDG `0700`/`0600` atômico), `INV-4` (DOM sem XSS), `INV-5` (Baileys `>= 7.2.4` ESM em Node `>= 20`), `INV-6` (URL E.164 validada + fallback `@lid`), `INV-7` (payload push `< 64 KiB`), `INV-8` (envio estritamente humano, sem ACKs automáticos).

## Coupling radar

Principais sinais transversais extraídos das notas `Saved for this epic` do PRD:
- **Identificador `chatId` e codec numérico:** compartilhados entre `E01` (alocação e persistência), `E02` (codificação `chatId * 100 + replyId`) e `E03` (decodificação e validação de faixa). Resolvidos em módulo único `src/codec.mjs`.
- **Tabela de respostas rápidas (`QUICK_REPLIES`):** `E01` envia o texto pelo `replyId` e `E02` renderiza os botões com rótulos curtos; o widget não importa ES modules diretamente (é colado no PhoneBox), portanto o teste automatizado de consistência deve garantir que os IDs `1..4` batam entre `src/config.mjs` e `widget/widget_wpp.html`.
- **Unix socket e `state.json`:** `E01` escreve ambos e `E03` os consome. Caminhos e permissões centralizados em `src/config.mjs`.
- **Envelope `PushPayload`:** `E01` publica em `POST /api/push/whatsapp_recentes` e `E02` lê `entry.data` em `window.phonebox.on('push', ...)`.

## Design paradigm and boundaries

Arquitetura local **monorepo minimalista orientada a eventos**, de runtime única (**Node.js 20+ ESM**) e processo contínuo único para a bridge + CLI leve efêmera para ações do PhoneBox + fragmento HTML estático sem build step para o iframe do PhoneBox.

```mermaid
flowchart TB
  subgraph Shared["Núcleo Compartilhado (zero deps externas)"]
    CFG["src/config.mjs (paths XDG, socket, QUICK_REPLIES, limites)"]
    COD["src/codec.mjs (encode/decode chatId*100+replyId, validações)"]
    STF["src/state.mjs (leitura/escrita atômica 0600, alocador chatId)"]
  end
  subgraph E01["E01 — Bridge"]
    BR["src/bridge.mjs (Baileys v7, LID/PN, backoff, push, unix sock)"]
  end
  subgraph E03["E03 — Action & Ops"]
    ACT["bin/wpp-action.mjs (abrir-wpp / responder-wpp)"]
    SYS["ops/ (systemd unit template + install.sh + config snippet)"]
  end
  subgraph E02["E02 — Widget"]
    WG["widget/widget_wpp.html (Custom HTML sem build)"]
  end
  BR --> CFG & COD & STF
  ACT --> CFG & COD & STF
  ACT -. "Unix socket /reply (0600)" .-> BR
  BR -. "POST /api/push/whatsapp_recentes" .-> WG
```

**Telemetria local para `OKR-1`/`OKR-3`:** logs estruturados em linha única (`pino`, nível `info`) emitidos para `journald` via stdout/stderr com `event`, `status`, `latencyMs`, `payloadBytes` e `chatId` — **nunca** registrando conteúdo de mensagem, nome de contato ou telefone completo.

## AI and probabilistic boundaries

A v1 inclui **um único componente probabilístico opcional e estritamente sob demanda (`E04`):** geração de 3 sugestões curtas de resposta via adaptador agnóstico de LLM (`src/llm-suggest.mjs`).

- **Execução determinística no controle:** autenticação, validação de `chatId`, checagem de estado e envio efetivo no WhatsApp continuam 100% determinísticos e exigem toque humano explícito (`INV-8`). O LLM **nunca** dispara envio diretamente.
- **Agnóstico de provedor (zero deps extras):** usa `fetch` nativo do Node 24 suportando dois formatos por variável de ambiente: `openai-compatible` (Gemini OpenAI endpoint, OpenAI, Groq, OpenRouter, DeepSeek, Ollama local) e `gemini` nativo (`generateContent`). Modelo e endpoint ficam apenas em config/env (`LLM_PROVIDER`, `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`), nunca hardcoded.
- **Circuito de custo e segurança:** zero chamadas em segundo plano; acionamento exclusivo por `replyId = 90` (`✨ Sugerir`); timeout de `8 s`; resposta forçada em JSON `string[3]` (cada item truncado em `120` chars); invalidação automática de `aiSuggestions` ao chegar nova mensagem no mesmo `chatId`; se não configurado ou indisponível, fallback gracioso (oculta botão `✨` ou exibe erro curto no card sem afetar as 4 frases fixas).
- **Privacidade:** nunca logar `LLM_API_KEY`, prompts nem texto de mensagens; recomendar Paid Tier (ex.: Gemini Flash-Lite) quando usar provedor em nuvem para impedir uso de mensagens pessoais em treino.

## Invariants and decisions

### AD-1 — Baileys v7.2.4+ ESM em Node.js 20+ `[ADOPTED]`
- **Binds:** `E01`
- **Prevents:** erro `ERR_REQUIRE_ESM`, vulnerabilidade crítica `GHSA-gr39-hf76-ppfv` (`7.1.1..7.2.1`) e quebra silenciosa do `printQRInTerminal`.
- **Rule:** O repositório declara `"type": "module"` em `package.json`, `engines.node >= 20`, dependência `@whiskeysockets/baileys >= 7.2.4`, renderização manual de QR via `qrcode-terminal` no evento `connection.update` e reconexão com backoff exponencial + jitter (2 s → 60 s), parando em `DisconnectReason.loggedOut`.
- **Why:** Única forma suportada e segura de executar Baileys em 2026-12.

### AD-2 — Suporte a JIDs PN (`@s.whatsapp.net`), LID (`@lid`) e Grupos (`@g.us`)
- **Binds:** `E01`, `E03`
- **Prevents:** descarte silencioso de conversas diretas `@lid` ou grupos importantes (`@g.us`) e geração de links `web.whatsapp.com/send?phone=<LID/GID>` inválidos.
- **Rule:** A bridge aceita JIDs terminados em `@s.whatsapp.net`, `@lid` e `@g.us` (rejeitando `status@broadcast`, `@broadcast`, `@newsletter`). Armazena o `jid` canônico e `isGroup` (`jid.endsWith('@g.us')`) para `sock.sendMessage(jid, { text })`; em grupos, resolve o nome via `sock.groupMetadata(jid)` com cache em memória e prefixa a prévia com o nome do remetente (`pushName`). Para chats pessoais, resolve `phone` via `remoteJid`/`remoteJidAlt`/`lidMapping`.
- **Why:** Grupos têm a mesma prioridade que chats pessoais para o usuário; `sendMessage` funciona igual nos três formatos e `abrir-wpp` cai no fallback seguro `https://web.whatsapp.com/` quando não há E.164.

### AD-3 — `chatId` inteiro monotônico persistente
- **Binds:** `all`
- **Prevents:** *race condition* onde nova mensagem desloca `chat_index` e envia resposta rápida à pessoa errada (`OKR-2`).
- **Rule:** Cada nova conversa 1:1 recebe `chatId = nextChatId++` persistido em `state.json` (faixa `1..9_999_999`, nunca reaproveitado após remoção). `abrir-wpp` recebe `chatId`; `responder-wpp` recebe `chatId * 100 + replyId` (`replyId` ∈ `1..99`). Se `chatId` não existir em `state.json`, a bridge responde HTTP `404` / erro `NO_CHAT` sem enviar nada.
- **Why:** `ShortcutValues.Limit` do PhoneBox é `1e12`, comportando `999_999_999` com folga de 1000×.

### AD-4 — IPC local por Unix domain socket `0600` (sem porta `8766`)
- **Binds:** `E01`, `E03`
- **Prevents:** colisão `EADDRINUSE` com a porta Wi-Fi/LAN HTTPS `8766` do PhoneBox (`Config.cs:827`) e ataques CSRF/DNS-rebinding via navegador.
- **Rule:** A bridge escuta exclusivamente em `$XDG_RUNTIME_DIR/phonebox-wpp/bridge.sock` (fallback `$XDG_STATE_HOME/phonebox-wpp/bridge.sock`), pasta `0700`, socket `0600`, removendo socket órfão antes do `listen`. Aceita apenas `POST /reply` com corpo JSON `<= 1 KiB`.
- **Why:** Controle de acesso garantido pelo kernel Linux para o usuário dono, zero portas TCP extras.

### AD-5 — Runtime única Node.js ESM para o action dispatcher
- **Binds:** `E03`
- **Prevents:** drift de constantes/codec entre duas linguagens (Node + Python) e duplicação de testes.
- **Rule:** Implementar `bin/wpp-action.mjs` em Node.js ESM puro (zero dependências npm externas, apenas `node:http`, `node:fs`, `node:child_process`), reutilizando `src/config.mjs`, `src/codec.mjs` e `src/state.mjs`. O PhoneBox chama `cmd: "<caminho absoluto do node>"` e `args: "<caminho absoluto>/bin/wpp-action.mjs <open|reply> {value}"`.
- **Why:** Alinhamento direto à filosofia minimalista (Ponytail) — Node 24 já é obrigatório para o Baileys v7. *(Nota: marcado como suposição `OQ-1` para confirmação pós-almoço caso o usuário prefira Python.)*

### AD-6 — Renderização sem XSS e persistência atômica XDG
- **Binds:** `all`
- **Prevents:** execução de JS injetado por mensagem do WhatsApp em iframe sem CSP (`W.html`) e vazamento/corrupção de `state.json` ou credenciais em `/tmp`.
- **Rule:** `widget/widget_wpp.html` proíbe `innerHTML`/`onclick` inline e usa exclusivamente `createElement`, `textContent` e `addEventListener`. Sessão Baileys (`auth/`) e `state.json` ficam em `$XDG_STATE_HOME/phonebox-wpp/` (`0700` dir, `0600` arquivos) gravados via arquivo temporário + `fs.rename`. `abrir-wpp` valida `https://web.whatsapp.com/` e E.164 (`^[1-9][0-9]{7,14}$`).

### AD-7 — Payload push enxuto (`< 64 KiB`) e ciclo de vida `systemd --user`
- **Binds:** `E01`, `E03`
- **Prevents:** rejeição silenciosa pelo limite `PushStore.MaxBytes = 64 KiB` e falha do `systemd` ao procurar `/usr/bin/node` quando o Node vem do `nvm`.
- **Rule:** A fila publicada contém no máximo `15` conversas, com `name` truncado em `64` chars e `lastMessage` em `140` chars (payload típico `< 4 KiB`). O template de unit `systemd --user` recebe o caminho absoluto real de `node` via script de instalação idempotente (`command -v node`), sem hardcode de `/usr/bin/node`.

### AD-8 — Adaptador agnóstico de LLM e reserva de `replyId` `90..93`
- **Binds:** `E04`, `E01`, `E02`
- **Prevents:** acoplamento a um único fornecedor de LLM, custo inesperado em segundo plano e envio de sugestão gerada para uma mensagem já superada.
- **Rule:** Reservar `replyId = 90` para gerar 3 sugestões sob demanda (nunca envia no WhatsApp) e `91..93` para enviar a opção escolhida via `responder-wpp` existente (`chatId * 100 + replyId`). Armazenar `aiSuggestions` atrelado a `lastMessageAt` do chat e invalidar imediatamente quando uma nova mensagem chegar.
- **Why:** Reutiliza o atalho numérico já existente no PhoneBox sem adicionar shortcuts nem dependências npm.

### AD-9 — Respostas rápidas editáveis via `~/.config/phonebox-wpp/replies.json` `[ADOPTED]`
- **Binds:** `E01`, `E02`
- **Prevents:** dessincronia entre rótulos no widget e texto enviado pela bridge, sem depender de campos de config inexistentes no widget `type: "html"` do PhoneBox (`widgets.json:54`).
- **Rule:** Carregar as 4 respostas rápidas de `${XDG_CONFIG_HOME:-~/.config}/phonebox-wpp/replies.json` (com fallback para os padrões: `1: "já te respondo"`, `2: "to em reunião agr, já retorno"`, `3: "ok, fechou"`, `4: "Me liga pfvr"`) e enviá-las em `PushPayload.quickReplies` (`[{ id, label, text }]`). O widget renderiza os botões dinamicamente a partir desse array (com fallback seguro se ausente).
- **Why:** Permite editar rótulos e textos em um único arquivo fora do Git, sem precisar recolar HTML no PhoneBox.

## Consistency conventions

| Concern | Convention |
| --- | --- |
| **Módulos e arquivos** | ESM `.mjs`, kebab-case (`wpp-action.mjs`), `widget_wpp.html` em `widget/` |
| **Caminhos XDG** | Estado/sessão: `${XDG_STATE_HOME:-~/.local/state}/phonebox-wpp/`; socket: `${XDG_RUNTIME_DIR:-$STATE_DIR}/bridge.sock` |
| **Permissões** | Diretórios `0700`; arquivos (`state.json`, `auth/*`, socket) `0600` |
| **IDs de shortcuts** | Hífen obrigatório (regra `Config.Slug()`): `abrir-wpp` e `responder-wpp` |
| **Chave de push** | `whatsapp_recentes` (`POST http://127.0.0.1:8765/api/push/whatsapp_recentes`) |
| **Datas / timestamps** | Epoch ms (`Date.now()`) no JSON; formatação `HH:MM` (`pt-BR`) apenas na exibição |
| **Erros IPC** | JSON `{ "ok": false, "code": "NO_CHAT" \| "BAD_REPLY" \| "DISCONNECTED" \| "BAD_REQUEST" }` |
| **Logs** | Estruturados (`pino`), sem conteúdo de mensagem, sem nomes reais, sem telefones completos |
| **Testes** | Runner nativo `node --test` (zero dependência de framework de testes extra) |

## Stack

| Name | Version | Papel |
| --- | --- | --- |
| **Node.js** | `>= 20.0.0` (local: `v24.24.0`) | Runtime única (bridge, action dispatcher, `node --test`) |
| **`@whiskeysockets/baileys`** | `>= 7.2.4` | Cliente WhatsApp Web ESM (acima da faixa vulnerável `<= 7.2.1`) |
| **`pino`** | `^9.6.0` | Logger estruturado exigido pelo Baileys e telemetria local |
| **`qrcode-terminal`** | `^0.12.0` | Renderização do QR no terminal via evento `connection.update` |
| **PhoneBox Agent** | `ersinkoc/phonebox` (`e6f28406`) | Host local (`127.0.0.1:8765`), push store e executor de shortcuts |
| **`systemd --user` + `xdg-open`** | Nativo Linux | Supervisão do daemon e abertura de conversa no navegador |

## Structural seed and operations

```text
whatsapp-widget/
├── package.json                 # "type": "module", engines >= 20, scripts: start, test
├── src/
│   ├── config.mjs               # Paths XDG, socket path, QUICK_REPLIES, limites
│   ├── codec.mjs                # encodeReply/decodeReply, validação chatId/phone/URL
│   ├── state.mjs                # Load/save atômico 0600, nextChatId, upsert/evict 15 chats
│   └── bridge.mjs               # Baileys v7, LID/PN, backoff, push PhoneBox, unix socket
├── bin/
│   └── wpp-action.mjs           # CLI acionada pelos shortcuts abrir-wpp / responder-wpp
├── widget/
│   └── widget_wpp.html          # Fragmento Custom HTML (sem innerHTML, sem <!DOCTYPE>)
├── ops/
│   ├── phonebox-wpp.service.tpl # Template systemd --user (__NODE_BIN__, __REPO_DIR__)
│   ├── phonebox-shortcuts.json  # Snippet de exemplo para ~/.config/PhoneBox/config.json
│   └── install.sh               # Instalação idempotente (cria dir 0700, unit, mostra snippet)
└── tests/
    ├── codec.test.mjs           # Testes de codificação, limites, corrida e URL
    ├── state.test.mjs           # Testes de persistência 0600, monotonicidade e payload <64K
    └── widget-consistency.test.mjs # Checa IDs de shortcuts, sem innerHTML e sync QUICK_REPLIES
```

```mermaid
erDiagram
  STATE_STORE ||--o{ CHAT_ENTRY : maintains
  STATE_STORE {
    int nextChatId
    int version
  }
  CHAT_ENTRY {
    int chatId
    string jid
    string phone
    string name
    string lastMessage
    bool unread
    int updatedAt
  }
  QUICK_REPLY {
    int replyId
    string label
    string text
  }
  CHAT_ENTRY ||..o{ QUICK_REPLY : encoded_via_chatId_x_100
```

**Operações e recuperação:**
- **Primeiro pareamento:** rodar `npm start` interativamente em terminal, escanear o QR no celular, encerrar (`Ctrl+C`) e então ativar `systemctl --user enable --now phonebox-wpp.service`.
- **Backup/reset de sessão:** `rm -rf ~/.local/state/phonebox-wpp/auth` força novo QR mantendo (ou zerando) `state.json`.
- **Ambiente gráfico:** `ops/install.sh` valida presença de `xdg-open` e avisa caso `DISPLAY`/`WAYLAND_DISPLAY` não estejam exportados no ambiente `systemd --user`.

## Contract index

| Contract | Status | Owning epic | Canonical path / schema resumo |
| --- | --- | --- | --- |
| **`PushPayload` (`whatsapp_recentes`)** | Definido | `E01` | `{ status, updatedAt: ms, aiEnabled: bool, quickReplies: [{ id, label, text }], items: [{ chatId, name, lastMessage, unread, timestamp, isGroup, hasPhone, aiSuggestions? }] }` — lido via `entry.data` |
| **Unix Socket `POST /reply`** | Definido | `E01` | `$XDG_RUNTIME_DIR/phonebox-wpp/bridge.sock` (`0600`); req `{ chatId, replyId }` → res `200 { ok: true }` ou `400/404/409/503 { ok: false, code }` |
| **`state.json` schema v1** | Definido | `E01` | `$XDG_STATE_HOME/phonebox-wpp/state.json` (`0600`); `{ version: 1, nextChatId: int, chats: ChatEntry[] }` |
| **PhoneBox Shortcuts (`config.json`)** | Definido | `E03` | `abrir-wpp` (`min: 1, max: 9999999, step: 1`, `args: ".../wpp-action.mjs open {value}"`); `responder-wpp` (`min: 101, max: 999999999, step: 1`, `args: ".../wpp-action.mjs reply {value}"`) |

## Capability map

| Epic | Módulo / localização | ADs / Convenções que regem |
| --- | --- | --- |
| **`E01` (Bridge + Push)** | `src/config.mjs`, `src/codec.mjs`, `src/state.mjs`, `src/bridge.mjs`, `package.json`, `tests/codec.test.mjs`, `tests/state.test.mjs` | `AD-1`, `AD-2`, `AD-3`, `AD-4`, `AD-6`, `AD-7` |
| **`E02` (Widget Painel)** | `widget/widget_wpp.html`, `tests/widget-consistency.test.mjs` | `AD-3`, `AD-6`, `AD-7` + `EXPERIENCE.md` |
| **`E03` (Ações + Operação Linux)** | `bin/wpp-action.mjs`, `ops/*` | `AD-2`, `AD-3`, `AD-4`, `AD-5`, `AD-6`, `AD-7` |
| **`E04` (Sugestões LLM sob demanda)** | `src/llm-suggest.mjs`, integração `replyId 90..93` em `src/bridge.mjs` e `widget/widget_wpp.html`, `tests/llm-suggest.test.mjs` | `AD-3`, `AD-6`, `AD-8` |

## Explicitly deferred decisions

- **Formato de arquivo de customização de respostas rápidas** → adiado para v2 (dono: `E01`/`E02`; gatilho: pedido após uso real).
- **Uso de `POST /api/notify` em falhas de ação** → decidir no refinamento de `E03` (`OQ-3`).
- **Suporte opcional a código de pareamento de 8 dígitos** → adiado para v2 (dono: `E01`; gatilho: QR ilegível no terminal).
- **Plugin nativo do PhoneBox (estágio 2)** → aguardar `ersinkoc/phonebox` suportar `backend`/`bridge`.

## Open questions

- **OQ-1 (DECIDIDO [2026-12-21]):** Node.js ESM único (`bin/wpp-action.mjs`).
- **OQ-2 (DECIDIDO [2026-12-21]):** respostas editáveis via `~/.config/phonebox-wpp/replies.json` (`AD-9`).
- **OQ-3 (DECIDIDO [2026-12-21]):** `POST /api/notify` no PhoneBox ativado **apenas em falhas**.
- **OQ-4 (DECIDIDO [2026-12-21]):** código de pareamento de 8 dígitos adiado para v2.
