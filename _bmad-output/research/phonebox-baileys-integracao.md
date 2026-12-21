# Pesquisa Técnica: Integração PhoneBox + Baileys v7 (Linux)

> **Escopo:** Verificação factual de todas as afirmações, APIs, portas, formatos e suposições de [plano-whatsapp-widget.md](../../plano-whatsapp-widget.md) contra:
> 1. O código-fonte real de `ersinkoc/phonebox` (commit `e6f2840675cca0c13f72362a6fc8cea1b89706ad`, inspecionado localmente em modo somente leitura);
> 2. O pacote npm `@whiskeysockets/baileys` **v7.2.4** e sua documentação oficial (`baileys.wiki`, guia de migração v7 e avisos de segurança do GitHub).

---

## 1. Resumo Executivo

- **Data da análise:** 2026-12-21
- **Veredito sobre a arquitetura base do plano:** **Viável com ajustes obrigatórios.**  
  A arquitetura em três componentes (`bridge` Node.js → `POST /api/push/whatsapp_recentes` → widget **Custom HTML** → `phonebox.run(id, value)` → *action dispatcher* local) funciona nativamente no Linux.  
  **Porém, o código e os passos descritos em `plano-whatsapp-widget.md` NÃO funcionam como estão** devido a **11 bugs/divergências concretas** (9 no lado PhoneBox e 2 blocos no lado Baileys v7), sendo vários **bloqueadores** ou **riscos graves de segurança/privacidade**:

| # | Lado | Severidade | Problema em `plano-whatsapp-widget.md` | Correção adotada |
|---|---|---|---|---|
| 1 | PhoneBox | **BLOQUEADOR** | Porta interna `127.0.0.1:8766` colide com a porta Wi-Fi/LAN HTTPS padrão do PhoneBox Agent (`Config.cs:826-827`). | Unix domain socket `$XDG_RUNTIME_DIR/phonebox-wpp/bridge.sock` (fallback `~/.local/state/phonebox-wpp/bridge.sock`), modo `0600`. |
| 2 | PhoneBox | **BLOQUEADOR** | Evento DOM `phonebox:data` **não existe** (`widgets/pc.js:31-52, 146`). | Usar `window.phonebox.on('push', (pushMap) => ...)`. |
| 3 | PhoneBox | **BLOQUEADOR** | Lê `phonebox.data.push.whatsapp_recentes.items` direto, mas cada item é um envelope `PushItem` `{ data, at, expiresAt }`. | Ler `entry && entry.data && entry.data.items` (e `entry.data.status`). |
| 4 | PhoneBox | **BLOQUEADOR** | IDs de shortcut `abrir_wpp` e `responder_wpp` usam `_`, mas `Config.Slug()` converte para **`abrir-wpp`** e **`responder-wpp`** (`pc.js:166` descarta silenciosamente). | Padronizar `abrir-wpp` e `responder-wpp` via `config.json` (campo `Id` é somente leitura na UI web). |
| 5 | PhoneBox | **BLOQUEADOR** | Coloca comando inteiro (`python3 /caminho/script.py open {value}`) em um único campo; execução com `value` usa `UseShellExecute = false` e exige `cmd` e `args` separados. | Separar `cmd` (binário absoluto) e `args` com `{value}` como token isolado sem aspas. |
| 6 | PhoneBox | **CRÍTICO (SEGURANÇA)** | `chat_index` posicional (`0..14`) reatribuído em cada `unshift`: nova mensagem 100 ms antes do toque faz a resposta rápida ir para **outra pessoa**! | Substituir por `chatId` inteiro monotônico persistente (`1..9_999_999`); codificação `chatId * 100 + replyId`. |
| 7 | PhoneBox | **MÉDIO (UI)** | Instrui configurar *Push key* no widget **Custom HTML** (opção inexistente), envia documento HTML completo duplicando `HTML_PRELUDE` e não sobrescreve `overflow: hidden`. | Enviar fragmento HTML (`<style>`, markup, `<script>`) lendo `whatsapp_recentes` direto no JS, com `overflow-y: auto; touch-action: pan-y`. |
| 8 | PhoneBox | **ALTO (SEGURANÇA)** | `innerHTML` sem escape + `onclick` inline em iframe **sem CSP** (`W.html`): uma mensagem recebida com `<img onerror=...>` executa JS no iframe e pode disparar `phonebox.run('responder-wpp', ...)`. | Construir todo o DOM com `document.createElement`, `textContent` e `addEventListener`. |
| 9 | PhoneBox | **MÉDIO (PRIVACIDADE/ESCALA)** | Estado salvo em `/tmp/phonebox_wpp.json` (legível/atacável em `/tmp`) sem escrita atômica nem teto de payload (`PushStore.MaxBytes = 64 KiB`). | Salvar sessão e estado em `~/.local/state/phonebox-wpp/` (`0700` dir, `0600` arquivos, `.tmp` + `rename`), truncar previews (140 chars) e limitar a 15 conversas. |
| 10 | Baileys v7 | **BLOQUEADOR + SEGURANÇA** | Usa CommonJS `require('@whiskeysockets/baileys')`, `printQRInTerminal: true` e reconexão recursiva sem atraso. Baileys v7.2.4 é **ESM-only** (`engines.node >= 20`), versões `7.1.1..7.2.1` têm falha crítica **`GHSA-gr39-hf76-ppfv`**, e `printQRInTerminal` foi depreciado. | Usar `"type": "module"` + ES `import`, fixar `@whiskeysockets/baileys >= 7.2.4`, renderizar `qr` via `qrcode-terminal` em `connection.update`, aplicar backoff exponencial com jitter e parar em `DisconnectReason.loggedOut`. |
| 11 | Baileys v7 | **BLOQUEADOR** | Descarta todo chat cujo `jid` não termine em `@s.whatsapp.net` e extrai `phone = jid.split('@')[0]`. No WhatsApp + Baileys v7, chats 1:1 chegam frequentemente como `@lid` (Linked Identity JID). | Aceitar `@s.whatsapp.net` e `@lid` (ignorando `@g.us`, `status@broadcast`, `@broadcast`, `@newsletter`). Usar `jid` canônico para `sendMessage` e resolver `phone` via `remoteJidAlt` / `sock.signalRepository.lidMapping` (com fallback seguro para `https://web.whatsapp.com/`). Escutar também `fromMe` para limpar `unread`. |

---

## 2. Verificação Factual — `ersinkoc/phonebox`

Todos os caminhos abaixo são relativos à raiz de `ersinkoc/phonebox` (commit `e6f2840675cca0c13f72362a6fc8cea1b89706ad`).

### 2.1 Colisão da Porta `8766`
- **Local HTTP padrão do PhoneBox Agent:** `127.0.0.1:8765` (`agent/PhoneBox.Agent/AgentEndpoint.cs:12`, `Program.cs:96`).
- **Porta Wi-Fi/LAN HTTPS opcional:** **`8766`** (`agent/PhoneBox.Agent/Config.cs:826-827`: `public int Port { get; set; } = 8766;`).
- **Impacto:** O plano original expõe a API HTTP interna da bridge em `127.0.0.1:8766`. Quando o usuário ativa o pareamento por Wi-Fi ou o *browser panel*, `wpp_bridge.js` ou o PhoneBox Agent falha com `EADDRINUSE`. Além disso, HTTP em loopback sem autenticação está sujeito a CSRF/DNS-rebinding por abas de navegador maliciosas.
- **Solução recomendada:** Unix domain socket em `$XDG_RUNTIME_DIR/phonebox-wpp/bridge.sock` (fallback `~/.local/state/phonebox-wpp/bridge.sock`), pasta `0700`, socket `0600`, removendo socket órfão na inicialização.

### 2.2 Widget Custom HTML (`type: "html"`)
- **Opções disponíveis (`agent/PhoneBox.Agent/widgets.json:54`):** apenas `html`, `url`, `transparent`, `swipe`, `spectrum`. **Não existe** opção *Push key* (essa opção `key` pertence ao widget `push` — *Pushed value*, `widgets.json:78`).
- **Renderização (`android/app/src/main/assets/www/widgets/pc.js:29-52, 134-146`):**
  - `<iframe class="html-frame" sandbox="allow-scripts" referrerpolicy="no-referrer">` — origem opaca (sem `allow-same-origin`), **sem header/meta CSP injetado**.
  - `frame.srcdoc = HTML_PRELUDE.replace('__PB_FRAME__', token) + (o.html || '')`.
  - `HTML_PRELUDE` já inclui `<!doctype html>`, `<meta name="color-scheme" content="dark">` e CSS base `html,body{margin:0;height:100%;background:transparent;color:#eef2f6;font-family:Roboto,"Segoe UI",system-ui,sans-serif;overflow:hidden}`.
  - Portanto, o HTML do widget deve ser apenas um **fragmento** e declarar `overflow-y: auto; touch-action: pan-y` no contêiner rolável.
- **API `window.phonebox` (`pc.js:31-38, 166-172`):**
  - `phonebox.data`: mapa com os últimos dados por `kind` (`state`, `push`, `weather`, `work`, `quotas`, e `spectrum` se habilitado).
  - `phonebox.on(kind, fn)`: registra listener para `kind` e, se `data[kind] !== undefined`, **invoca `fn(data[kind])` imediatamente**.
  - **Não existe** evento DOM `phonebox:data` nem `e.detail.push.*`. O painel envia `postMessage({ phonebox: 'data', kind, value }, '*')` e o prelude despacha para `phonebox.on`.
  - `phonebox.run(id, value)`: converte `value = Number(v)` (ignora se `!isFinite(v)`), aplica *throttle* no cliente (`VALUE_GAP = 300` ms por `id`) e fila serializada no painel; no servidor, `ValueRateGate.PerSecond = 4` por `id` (`ShortcutValues.cs:295-325`). Se `id` não existir exatamente em `cfg.shortcuts`, é **descartado silenciosamente** (`pc.js:166`).
  - `400` ou segundo `429` exibem o toast `panel.valueRefused` (*The PC refused this number*).

### 2.3 Endpoint `POST /api/push/{key}` e Envelope `PushItem`
- **Rotas (`Program.cs:916-926`):** `GET /api/push`, `GET /api/push/{key}`, `POST|PUT /api/push/{key}` (`?ttl=<seg>` opcional), `DELETE /api/push/{key}`.
- **Regex da chave (`PushStore.cs:133, 405`):** `^[A-Za-z0-9_.\-]{1,64}$`. Portanto `whatsapp_recentes` (com `_`) **é válida**.
- **Envelope retornado ao widget (`PushStore.cs:7`, `main.js:2499, 5722`):**
  ```json
  {
    "whatsapp_recentes": {
      "data": { "status": "connected", "updatedAt": 1766329200000, "items": [...] },
      "at": 1766329200000,
      "expiresAt": null
    }
  }
  ```
- **Limites (`PushStore.cs:47-53`):** `MaxBytes = 64 * 1024` (64 KiB), `MaxDepth = 32`, `MaxItems = 200`. Persistido em `~/.config/PhoneBox/data.json` com permissão `0600`.
- **Segurança local (`LocalPeer.cs:21-22, 331-351`, `RequestGate.cs:199-208`):** na porta `127.0.0.1:8765` não exige token, mas verifica o `uid` dono do socket via `/proc/net/tcp` (somente mesmo usuário ou `root`).

### 2.4 Shortcuts (`abrir-wpp` e `responder-wpp`)
- **IDs (`Config.cs:2563-2582, 3164-3168`):** `Slug()` converte qualquer caractere fora de `[a-z0-9]` (incluindo `_`) em `-`. `abrir_wpp` vira `abrir-wpp` e `responder_wpp` vira `responder-wpp`.
- **UI web (`settings.html:7736`):** o campo `Id` é somente leitura (gerado a partir do `Label` ao salvar). Para garantir IDs exatos, documentar e fornecer snippet para `~/.config/PhoneBox/config.json`.
- **Execução com `value` (`Shortcuts.cs:421-432`, `ShortcutValues.cs:54-62, 74-90, 235-262`):**
  - `cmd` e `args` são campos **separados**, executados com `UseShellExecute = false` (sem shell).
  - `cmd` deve apontar para um executável válido e com permissão `X_OK` (preferir caminho absoluto como o `node` instalado).
  - `{value}` deve estar em `args` como argumento **isolado e sem aspas** (ex.: `/caminho/wpp-action.mjs reply {value}`).
  - Limite numérico: `±1e12` (`ShortcutValues.Limit`), até 6 casas decimais, regex estrita `^-?[0-9]{1,15}(\.[0-9]{1,12})?$`, sem risco de *command injection*.
  - `min: 0` (ou `1` / `101`) evita que valores negativos sejam interpretados como flags CLI.
  - Execução é *fire-and-forget*: sem timeout, sem captura de stdout/stderr para o widget. Erros devem ser logados localmente e, opcionalmente, notificados via `POST /api/notify`.

### 2.5 Codificação Numérica Sem *Race Condition*
- No plano original, `index = 0..14` muda toda vez que uma nova mensagem chega (`unshift`). Como o *push* para o celular e o toque humano não são atômicos, tocar em "Já te respondo!" para *João* (`0 * 100 + 1 = 1`) logo após *Maria* mandar mensagem envia a resposta para **Maria** — bug crítico em mensageria real.
- Com `ShortcutValues.Limit = 1e12`, um **`chatId` inteiro monotônico persistente** (`1..9_999_999`) elimina completamente o problema:
  - `abrir-wpp`: `min: 1`, `max: 9999999`, `step: 1` → valor = `chatId`.
  - `responder-wpp`: `min: 101`, `max: 999999999`, `step: 1` → valor = `chatId * 100 + replyId` (`replyId` ∈ `1..99`).
  - Se `chatId` não existir mais na tabela de estado (ex.: expirou ou foi limpo), a ação falha com segurança sem enviar mensagem a outro contato.

### 2.6 Segurança do Iframe e do Estado Local
- **XSS no iframe:** `W.html` não impõe CSP. Um contato pode enviar uma mensagem contendo `<img src=x onerror="window.phonebox.run('responder-wpp', 101)">`. O uso estrito de `createElement` + `textContent` + `addEventListener` neutraliza o vetor.
- **Privacidade do estado:** `/tmp/phonebox_wpp.json` é arriscado (exposição de prévia de mensagens privadas e risco de symlink). Guardar em `$XDG_STATE_HOME/phonebox-wpp/` (`~/.local/state/phonebox-wpp/`), diretório `0700`, arquivos `0600` (`state.json` e `auth/`), escrita atômica (`<arquivo>.tmp` + `fs.rename`).
- **Validação de URL:** validar que a URL aberta por `xdg-open` usa estritamente `https://web.whatsapp.com/` e que o `phone` contém apenas dígitos E.164 (`^[1-9][0-9]{7,14}$`).

---

## 3. Verificação Factual — `@whiskeysockets/baileys` v7.2.4

Dados obtidos diretamente via `npm view @whiskeysockets/baileys` e `baileys.wiki` em 2026-12-21:

- **Versão atual no npm:** `7.2.4`
- **Requisitos:** Node.js **`>= 20.0.0`** (ambiente atual: `v24.24.0` — compatível).
- **Segurança:** O README oficial alerta explicitamente para usar **`>= 7.2.2`**. Versões `7.1.1` a `7.2.1` possuem vulnerabilidade crítica (`GHSA-gr39-hf76-ppfv`), e versões `< 7.0.2` possuem múltiplas vulnerabilidades anteriores.
- **ESM-only (`"type": "module"`):** `require('@whiskeysockets/baileys')` falha com `ERR_REQUIRE_ESM`. O `package.json` do projeto deve declarar `"type": "module"` e usar `import makeWASocket, { DisconnectReason, useMultiFileAuthState } from '@whiskeysockets/baileys'`.
- **QR Code:** `printQRInTerminal` foi depreciado/removido na prática. Deve-se ouvir o campo `qr` em `sock.ev.on('connection.update', ({ qr, connection, lastDisconnect }) => ...)` e renderizar via `qrcode-terminal` (ou oferecer código de pareamento de 8 dígitos como alternativa futura).
- **Peer / inspeção de desconexão:** `@hapi/boom` é usado para inspecionar `lastDisconnect?.error?.output?.statusCode`. Comparar com `DisconnectReason.loggedOut`; em qualquer outro motivo, reconectar com **backoff exponencial + jitter** (ex.: 2s → 4s → 8s → ... até 60s), nunca em recursão imediata infinita.
- **ACKs desativados por padrão:** A v7 não envia mais ACKs de entrega automáticos para reduzir risco de banimento — não reativar.
- **Dualidade LID (`@lid`) vs PN (`@s.whatsapp.net`):**
  - Mensagens diretas 1:1 chegam cada vez mais com `remoteJid` no formato `@lid`, não apenas `@s.whatsapp.net`.
  - O estado de autenticação precisa persistir chaves `lid-mapping`, `device-list` e `tctoken` (o `useMultiFileAuthState` da v7 gerencia isso).
  - `msg.key.remoteJidAlt` traz o JID alternativo (PN quando `remoteJid` é LID, e vice-versa).
  - `sock.signalRepository.lidMapping.getPNForLID(lid)` resolve o telefone em cache quando já conhecido.
  - `sock.sendMessage(jid, { text })` aceita tanto `@lid` quanto `@s.whatsapp.net`, logo o `jid` canônico deve ser preservado para envio de resposta rápida.
  - Para `abrir-wpp`, se houver `phone` válido (`^[1-9][0-9]{7,14}$`), abrir `https://web.whatsapp.com/send?phone=<phone>`; se for `@lid` sem PN conhecido ainda, abrir `https://web.whatsapp.com/` como fallback gracioso e notificar.
  - **Mensagens `fromMe`:** ouvir `messages.upsert` também quando `msg.key.fromMe === true` permite atualizar `lastMessage` (`Você: ...`) e limpar `unread: false` quando o usuário responde pelo celular ou navegador.
- **Serialização de protos:** quando necessário serializar/desserializar estruturas do Baileys, usar `BufferJSON` (`JSON.stringify` puro corrompe `Buffer`).
- **Node `systemd --user`:** no ambiente do usuário, o Node está via nvm (`/home/gilvalente/.nvm/versions/node/v24.24.0/bin/node`), não necessariamente em `/usr/bin/node`. A unit `systemd --user` e o script de instalação devem resolver e gravar o caminho real do executável `node` (nunca fixar `/usr/bin/node`).

---

## 4. Simplificação Arquitetural Recomendada (Lente Ponytail)

O plano original mistura **duas runtimes** (Node.js para `wpp_bridge.js` e Python para `wpp_action.py`), duplicando constantes (caminho do estado, endpoint IPC, codificação `chatId * 100 + replyId`).  
Como Node.js 24 já é obrigatório para o Baileys v7, usar **apenas Node.js ESM** (`bin/wpp-action.mjs` compartilhando `src/config.mjs` e `src/codec.mjs` com `src/bridge.mjs`) elimina uma runtime, evita drift entre linguagens e mantém zero dependências extras no dispatcher (apenas `node:http`, `node:fs`, `node:child_process`).
