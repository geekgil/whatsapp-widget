---
title: "Initiative PRD — WhatsApp Widget para PhoneBox"
template: prd
label: "Initiative PRD"
version: 1.5.0
status: final
created: "2026-12-21"
updated: "2026-12-21"
mode: freeform
view: offer
sources:
  - plano-whatsapp-widget.md
  - _bmad-output/research/phonebox-baileys-integracao.md
  - _bmad-output/initiative-whatsapp-widget/brief-whatsapp-widget/brief-whatsapp-widget.md
---

# Initiative PRD — WhatsApp Widget para PhoneBox

## Table of Contents

- [Problem and users](#problem-and-users)
- [OKRs](#okrs)
- [Scope and non-goals](#scope-and-non-goals)
- [Invariants](#invariants)
- [Shared nouns and seams](#shared-nouns-and-seams)
- [Journeys](#journeys)
- [Capabilities Matrix](#capabilities-matrix)
- [Epic map](#epic-map)
- [Deferred decisions and risks](#deferred-decisions-and-risks)

## Problem and users

Este PRD define o contrato de produto e os limites entre épicos para o **WhatsApp Widget para PhoneBox** no Linux, consolidando [plano-whatsapp-widget.md](../../../plano-whatsapp-widget.md), [phonebox-baileys-integracao.md](../../research/phonebox-baileys-integracao.md) e [brief-whatsapp-widget.md](../brief-whatsapp-widget/brief-whatsapp-widget.md).

**Problema:** mensagens diretas do WhatsApp exigem alternância de janela ou desbloqueio do celular principal mesmo quando bastaria um aviso rápido ("Já te respondo!", "Em reunião"). Notificações do sistema somem em segundos, e o widget **Custom HTML** do PhoneBox opera em sandbox que só aceita parâmetros numéricos inteiros em `phonebox.run(id, value)`. Além disso, o rascunho inicial contém 11 divergências técnicas contra `ersinkoc/phonebox` e `@whiskeysockets/baileys` v7.2.4.

**Usuários:**
- **Primário:** **Gileade** (desenvolvedor no Linux com PhoneBox Agent local e celular Android como painel de mesa), que deseja triar mensagens diretas 1:1 e enviar respostas curtas sem quebrar o foco.
- **Secundário:** usuários Linux da comunidade PhoneBox que desejem auto-hospedar a integração localmente.
- **Não-usuários:** times de atendimento multi-operador, automações de disparo em massa ou contas corporativas que exigem WhatsApp Cloud API.

## OKRs

**Objetivo 1:** Permitir triagem e resposta rápida de mensagens diretas no painel de mesa com segurança e sem perder o foco no Linux.

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Epics |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **OKR-1** | Latência ponta a ponta entre recebimento na bridge e atualização do payload no PhoneBox | Não existe (manual) | `<= 3 s` (p95) | `<= 1,5 s` (p95) | `<= 800 ms` (p95) | Log estruturado local com `receivedAt` vs `pushedAt` (sem PII) em uso real e teste integrado | `E01`, `E02` |
| **OKR-2** | Taxa de respostas rápidas entregues ao destinatário exato tocado pelo usuário (mesmo sob chegada concorrente de novas mensagens) | Não mensurado (rascunho posicional falha sob corrida) | `100%` em teste de corrida (`chatId` monotônico) | `100%` em teste + rejeição segura (`NO_CHAT`) de IDs expirados | `100%` + confirmação visual de estado `Enviado`/`Falha` via atualização do card | Testes unitários/integração do codec e da bridge simulando `unshift` concorrente antes do `/reply` | `E01`, `E02`, `E03` |
| **OKR-3** | Confiabilidade operacional da bridge Linux e higiene de segurança local | Processo manual sem serviço | Sobe via `systemd --user`, reconecta com backoff e passa 100% dos checks de segurança (`0700`/`0600`, sem porta `8766`, sem `innerHTML`) | Recuperação automática `< 60 s` em queda de rede e `0` erros não tratados em 7 dias de uso | Diagnóstico claro de QR/logout no painel + script de instalação idempotente validado em máquina limpa | Verificação de serviço `systemctl --user`, suite de testes automatizados e auditoria `/ponytail-review` | `E01`, `E02`, `E03` |

**Contra-métricas:**
- **Taxa de desconexão/bloqueio da conta WhatsApp** (mantém `OKR-1` e `OKR-2` honestos): zero ACKs automáticos extras e zero envios sem ação manual explícita do usuário.
- **Tamanho do payload push** (mantém `OKR-1` honesto): sempre abaixo de `16 KiB` (folga de 4× sobre `PushStore.MaxBytes = 64 KiB`).

## Scope and non-goals

### Dentro da v1 (agora)
- Conexão Baileys v7.2.4+ (ESM, Node 20+) para conta pessoal com QR code no terminal no primeiro pareamento.
- Fila das últimas 15 conversas pessoais (`@s.whatsapp.net` e `@lid`) e grupos (`@g.us`), ignorando apenas status/broadcasts e canais (`@newsletter`), com suporte a `fromMe` para limpar `unread`.
- Publicação de status da conexão (`connected`, `reconnecting`, `qr_required`, `logged_out`) e lista de conversas via `POST http://127.0.0.1:8765/api/push/whatsapp_recentes`.
- Widget Custom HTML escuro, rolável, à prova de XSS, com 4 respostas rápidas por conversa.
- Respostas rápidas fixas + botão opcional **sob demanda** `✨ Sugerir` (`replyId = 90`, enviáveis por `91..93`) usando adaptador agnóstico a provedor de LLM (ex.: Gemini Flash-Lite, OpenAI-compatible, Ollama local) — zero chamadas automáticas em segundo plano.
- Atalhos `abrir-wpp` (`chatId`) e `responder-wpp` (`chatId * 100 + replyId`) usando dispatcher Node.js ESM e Unix domain socket (`0600`).
- Persistência privada em XDG (`~/.local/state/phonebox-wpp/`), escrita atômica e serviço `systemd --user`.

### Mais tarde (pós-v1)
- Arquivo de configuração local para customizar respostas rápidas (gatilho: incômodo real após 2 semanas de uso com as 4 frases padrão).
- Pareamento por código de 8 dígitos (gatilho: terminal sem renderização legível de QR).
- Filtro "somente não lidas" e botão manual "dispensar/limpar" no widget (gatilho: fila cheia de conversas já resolvidas).
- Migração para plugin nativo estágio 2 do PhoneBox (gatilho: lançamento de `backend`/`bridge` no `ersinkoc/phonebox`).

### Nunca (não-objetivos permanentes)
- Canais (`@newsletter`), comunidades e status/broadcasts (`status@broadcast`).
- Chamadas de LLM em segundo plano para todas as mensagens recebidas (somente sob demanda via botão `✨ Sugerir`).
- Armazenar ou expor chaves de sessão do WhatsApp (`auth_info_baileys/`) ou prévias de mensagens no repositório Git ou em `/tmp`.
- Abrir porta HTTP na rede local ou colidir com a porta `8766` do PhoneBox Agent.
- Aceitar texto livre arbitrário ou comandos shell vindos do iframe do widget.

## Invariants

- **INV-1 — Destinatário estável:** The bridge and action dispatcher shall identify every conversation with a persistent monotonic integer `chatId` (never a positional array index).
- **INV-2 — Sem colisão de porta e IPC local:** The bridge shall accept internal action commands only through a `0600` Unix domain socket (never TCP port `8766`).
- **INV-3 — Isolamento e privacidade XDG:** The bridge shall store auth state and previews atomically inside `$XDG_STATE_HOME/phonebox-wpp/` (`0700` dir, `0600` files).
- **INV-4 — Renderização sem XSS:** The widget shall build all dynamic chat content using `document.createElement` and `textContent`, never `innerHTML` with external message data.
- **INV-5 — Segurança da dependência Baileys:** The project shall depend on `@whiskeysockets/baileys >= 7.2.4` in ESM mode (`"type": "module"`) on Node.js `>= 20`.
- **INV-6 — Validação de URL:** IF `abrir-wpp` receives no valid E.164 phone, THEN the dispatcher shall open `https://web.whatsapp.com/` instead of raw LIDs.
- **INV-7 — Limite de payload do PhoneBox:** The bridge shall keep the JSON body posted to `/api/push/whatsapp_recentes` strictly below `64 KiB` (`PushStore.MaxBytes`).
- **INV-8 — Ação humana e sem flood:** The bridge shall send outbound messages only from manual `responder-wpp` taps, without automatic delivery ACKs.

## Shared nouns and seams

| Substantivo | Definição | Estados principais | Dono do registro |
| --- | --- | --- | --- |
| **ChatEntry** | Conversa direta 1:1 exibida na fila recente (máx. 15). | `unread`, `read`, `replied_me`, `evicted` | `src/bridge.mjs` (`state.json`) |
| **chatId** | Inteiro monotônico persistente (`1..9_999_999`) atribuído na criação de um `ChatEntry` e nunca reaproveitado após remoção. | `active`, `expired` | `src/bridge.mjs` (`state.json`) |
| **QuickReply** | Uma das 4 frases curtas com ID numérico fixo (`1..4`, espaço reservado `1..99`). | `static` (v1) | `src/config.mjs` (espelhado no widget) |
| **BridgeStatus** | Estado de conectividade da sessão Baileys publicado junto à fila. | `qr_required`, `reconnecting`, `connected`, `logged_out` | `src/bridge.mjs` |
| **ActionCommand** | Pedido numérico validado pelo PhoneBox (`abrir-wpp` ou `responder-wpp`) entregue ao dispatcher. | `received`, `dispatched`, `rejected` | `bin/wpp-action.mjs` |

```mermaid
flowchart LR
  WA["WhatsApp Servers (Baileys v7)"] <-->|"WebSocket E2EE (PN / LID)"| BR["Bridge Node ESM (src/bridge.mjs)"]
  BR -->|"atomic 0600"| ST["$XDG_STATE_HOME/phonebox-wpp/state.json"]
  BR -->|"POST /api/push/whatsapp_recentes"| PB["PhoneBox Agent (127.0.0.1:8765)"]
  PB -->|"postMessage -> phonebox.on('push')"| WG["Widget Custom HTML (sandbox)"]
  WG -->|"phonebox.run('abrir-wpp' | 'responder-wpp', num)"| PB
  PB -->|"UseShellExecute=false (cmd + args)"| AC["Action Dispatcher (bin/wpp-action.mjs)"]
  AC -->|"read chatId"| ST
  AC -->|"POST /reply via bridge.sock (0600)"| BR
  AC -->|"xdg-open https://web.whatsapp.com/..."| BRW["Navegador padrão"]
```

```mermaid
stateDiagram-v2
  [*] --> qr_required: sem sessão válida
  qr_required --> connected: QR escaneado
  connected --> reconnecting: queda de rede / timeout
  reconnecting --> connected: backoff bem-sucedido
  reconnecting --> logged_out: DisconnectReason.loggedOut
  connected --> logged_out: sessão revogada no celular
  logged_out --> qr_required: novo pareamento manual
```

**Costuras externas (*seams*):**
- **PhoneBox Agent (`ersinkoc/phonebox`):** fornece `POST /api/push/{key}` (`127.0.0.1:8765`, isolamento por `uid`), `postMessage` para `phonebox.on('push')` e execução validada de `shortcuts` (`abrir-wpp`, `responder-wpp`).
- **WhatsApp Web via Baileys v7:** biblioteca não oficial; exige atenção a `GHSA-gr39-hf76-ppfv`, JIDs `@lid` e uso moderado.
- **Desktop Linux (`xdg-open`, `systemd --user`):** sessão gráfica para abrir navegador e gerenciamento de ciclo de vida do processo do usuário.

## Journeys

- **UJ-1 — Primeiro pareamento e exibição da primeira mensagem:** Gileade instala dependências Node 20+, inicia a bridge, escaneia o QR code no terminal com o celular (*Aparelhos conectados*), recebe uma mensagem direta 1:1 (seja `@s.whatsapp.net` ou `@lid`) e vê o card aparecer no painel PhoneBox em poucos segundos (`E01` → `E02`).
- **UJ-2 — Resposta rápida com 1 toque sob mensagem concorrente:** Gileade vê uma mensagem não lida de *João* (`chatId = 12`) no PhoneBox. Um instante antes de tocar em "Já te respondo!", chega uma nova mensagem de *Maria* (`chatId = 13`). O widget envia `1201` (`12 * 100 + 1`) para `responder-wpp`, o dispatcher aciona a bridge via Unix socket e **João** (não Maria) recebe a resposta; o card de João marca `Você: Já te respondo!` e perde a barra verde de não lida (`E02` → `E03` → `E01`).
- **UJ-3 — Abrir conversa completa no WhatsApp Web:** Gileade precisa digitar uma resposta longa, toca no título/prévia do card no PhoneBox, `abrir-wpp` recebe `chatId`, valida o telefone E.164 (ou cai para `https://web.whatsapp.com/` se for `@lid` sem PN conhecido) e abre o chat no navegador padrão (`E02` → `E03`).

## Capabilities Matrix

| ID | Capability | Owning Epics | OKRs Moved |
| --- | --- | --- | --- |
| **CAP-1** | Bridge WhatsApp Baileys v7 segura, estável e sincronizada com o PhoneBox via push | `E01` | `OKR-1`, `OKR-2`, `OKR-3` |
| **CAP-2** | Widget Custom HTML escuro, seguro contra XSS, em tempo real e focado em triagem rápida | `E02` | `OKR-1`, `OKR-2`, `OKR-3` |
| **CAP-3** | Execução segura de ações (`abrir-wpp` / `responder-wpp`), IPC local por Unix socket e operação `systemd --user` no Linux | `E03` | `OKR-2`, `OKR-3` |
| **CAP-4** | Sugestões contextuais sob demanda (3 opções curtas) via adaptador agnóstico a provedor de LLM (padrão recomendado: Gemini Flash-Lite) | `E04` | `OKR-1`, `OKR-2`, `OKR-3` |

## Epic map

### E01: Bridge WhatsApp Baileys v7 e Push para o PhoneBox
- **Capabilities:** `CAP-1` (`OKR-1`, `OKR-2`, `OKR-3`)
- **Entrega:** Serviço Node.js ESM com Baileys `>= 7.2.4`, QR no terminal, suporte a `@s.whatsapp.net`/`@lid` e `fromMe`, `chatId` monotônico persistente em XDG `0700`/`0600`, backoff exponencial, servidor de IPC em Unix socket (`bridge.sock`) e push para `POST /api/push/whatsapp_recentes` (`< 64 KiB`).
- **Outcome verificável:** Nova mensagem 1:1 atualiza `state.json` e `/api/push/whatsapp_recentes` com `chatId` estável; chamada `/reply` pelo socket envia resposta e limpa `unread`.
- **Depende de:** nenhum (primeiro épico).
- *Saved for this epic:* não usar `printQRInTerminal`; aceitar chats pessoais (`@s.whatsapp.net`/`@lid`) e grupos (`@g.us`, exibindo nome do grupo via `groupMetadata` em cache e `Remetente: msg`), ignorando broadcasts/status/newsletters; não reativar ACKs de entrega; truncar preview em 140 chars; manter máximo de 15 conversas.

### E02: Widget Custom HTML no Painel PhoneBox
- **Capabilities:** `CAP-2` (`OKR-1`, `OKR-2`, `OKR-3`)
- **Entrega:** Fragmento `widget/widget_wpp.html` consumindo `window.phonebox.on('push', ...)` e envelope `entry.data`, renderizado exclusivamente com `createElement`/`textContent`, scroll `overflow-y: auto; touch-action: pan-y`, banner de status da conexão e botões de resposta rápida usando `chatId * 100 + replyId`.
- **Outcome verificável:** Widget exibe corretamente todos os estados (`connected`, `reconnecting`, `qr_required`, `logged_out`, vazio e lista rolável), neutraliza payload HTML malicioso e dispara `abrir-wpp` / `responder-wpp` com valores exatos.
- **Depende de:** contrato JSON `PushPayload` definido em `E01` (documentado no `arch-spine`).
- *Saved for this epic:* zero `innerHTML` e zero `onclick` inline; feedback visual imediato de toque (debounce visual ~300 ms); nunca incluir `<!DOCTYPE html>` duplicado nem instruir configurar *Push key* no widget `html`.

### E03: Dispatcher de Ações e Operação Linux (`systemd --user`)
- **Capabilities:** `CAP-3` (`OKR-2`, `OKR-3`)
- **Entrega:** CLI `bin/wpp-action.mjs` compartilhando `src/config.mjs` e `src/codec.mjs`, validação de faixa e URL E.164/fallback `@lid`, snippet pronto para `~/.config/PhoneBox/config.json` (`abrir-wpp` e `responder-wpp` com `cmd`/`args` separados), template `systemd --user` e script de instalação idempotente que resolve o caminho real do `node`.
- **Outcome verificável:** Acionar `abrir-wpp` e `responder-wpp` via PhoneBox funciona sem porta `8766`; serviço `systemd --user` inicia automaticamente e mantém socket `0600` íntegro.
- **Depende de:** contrato de Unix socket e `state.json` de `E01`.
- *Saved for this epic:* preferir Node ESM em vez de Python para runtime única; fallback `POST /api/notify` opcional em caso de erro de envio ou `chatId` inexistente.

### E04: Sugestões de Resposta Sob Demanda (LLM Agnóstico)
- **Capabilities:** `CAP-4` (`OKR-1`, `OKR-2`, `OKR-3`)
- **Entrega:** Adaptador `src/llm-suggest.mjs` (zero dependências npm extras, usando `fetch` nativo do Node 24) com suporte a `openai-compatible` e `gemini` nativo via variáveis de ambiente (`LLM_PROVIDER`, `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`). Reutiliza `responder-wpp` com `replyId = 90` (gerar 3 sugestões, sem enviar no WhatsApp) e `91..93` (enviar a opção escolhida). Invalida sugestões ao chegar nova mensagem no chat e oculta o botão `✨` quando não configurado.
- **Outcome verificável:** Ao tocar em `✨ Sugerir`, 3 frases curtas aparecem no card em até 3 s (`Good: <= 1,5 s`), nenhuma chamada LLM ocorre sem toque manual e nova mensagem concorrente invalida sugestões antigas antes do envio.
- **Depende de:** `E01` (socket `/reply` e buffer de contexto por chat), `E02` (renderização dos botões `90..93`).
- *Saved for this epic:* padrão sugerido `Gemini Flash-Lite` (Paid Tier 1 por privacidade), mas 100% configurável para qualquer API compatível (OpenAI, Groq, OpenRouter, Ollama local); nunca logar `LLM_API_KEY` nem texto de mensagem; sempre truncar cada sugestão em 120 chars.

**Épico inicial recomendado:** **`E01`**, pois estabelece o estado persistido (`chatId`), o payload de push e o servidor Unix socket consumidos diretamente por `E02`, `E03` e `E04`.

## Deferred decisions and risks

| ID | Questão / Decisão adiada | Dono | Quando decidir |
| --- | --- | --- | --- |
| **OQ-1** | Runtime única Node.js ESM (`bin/wpp-action.mjs`) vs Python stdlib? | Gileade | **DECIDIDO [2026-12-21]:** Node.js ESM único |
| **OQ-2** | 4 frases rápidas padrão e edição via config? | Gileade | **DECIDIDO [2026-12-21]:** `1: "já te respondo"`, `2: "to em reunião agr, já retorno"`, `3: "ok, fechou"`, `4: "Me liga pfvr"`. Editáveis em `~/.config/phonebox-wpp/replies.json` (widget `html` do PhoneBox não suporta campos customizados em Settings) |
| **OQ-3** | Enviar `POST /api/notify` no PhoneBox em falhas de ação? | `E03` | **DECIDIDO [2026-12-21]:** Sim, apenas em falhas |
| **OQ-4** | Suporte opcional a código de pareamento de 8 dígitos? | `E01` / v2 | **DECIDIDO [2026-12-21]:** Adiado para v2 (QR na v1) |

### Riscos globais
- **Risco de bloqueio/ToS (WhatsApp Web não oficial):** mitigado mantendo uso estritamente pessoal, manual (1 toque), sem ACKs extras e sem bots.
- **Quebra de protocolo em atualizações futuras do WhatsApp Web:** mitigado mantendo `@whiskeysockets/baileys >= 7.2.4` atualizável via npm sem acoplar internals desnecessários.
- **Ambiente gráfico no `systemd --user`:** se `phonebox-agent` ou o serviço for iniciado fora da sessão gráfica, `xdg-open` pode falhar por falta de `DISPLAY`/`WAYLAND_DISPLAY`/`DBUS_SESSION_BUS_ADDRESS`; mitigado documentando e checando essas variáveis no guia de setup de `E03`.
