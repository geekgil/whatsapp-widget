# Plano de Implementação: Widget de WhatsApp com Respostas Rápidas no PhoneBox (Linux)

## 1. Visão Geral da Arquitetura
Como o widget **Custom HTML** do PhoneBox funciona em *sandbox* e os atalhos `phonebox.run(id, value)` aceitam apenas **parâmetros numéricos inteiros** (bloqueando strings arbitrárias por segurança), a integração com o WhatsApp utiliza uma ponte local contínua e um esquema de **codificação numérica**:

1. **Bridge Local (`wpp_bridge.js`):** Serviço Node.js rodando em segundo plano no Linux usando a biblioteca **Baileys** (conexão leve via WebSocket, sem abrir navegador oculto). Ele escuta novas mensagens, mantém uma fila das últimas conversas recentes em `/tmp/phonebox_wpp.json` e envia o estado atualizado para `POST http://127.0.0.1:8765/api/push/whatsapp_recentes`.
2. **Codificação Numérica (`chat_index * 100 + reply_id`):** Para permitir respostas rápidas via `phonebox.run`, cada conversa recebe um índice (`0` a `49`) e cada resposta pronta recebe um ID (`1` a `99`). O número enviado carrega os dois dados simultaneamente.
3. **Executor de Ações (`wpp_action.py`):** Script acionado pelos *Shortcuts* do PhoneBox que decodifica o número recebido e:
   * Abre a conversa específica no navegador padrão (`xdg-open "https://web.whatsapp.com/send?phone=..."`).
   * Envia o comando de resposta rápida para uma pequena API HTTP interna exposta pelo `wpp_bridge.js`.

---

## 2. Pré-requisitos no Linux
* **PhoneBox Agent** rodando localmente na porta `8765`.
* **Node.js 18+** e **npm** instalados no Linux.
* **Python 3.8+** instalado (para o script leve acionado pelos *Shortcuts*).
* **WhatsApp Web** previamente logado no seu navegador padrão (para que o clique de abrir conversa vá direto ao chat).

---

## 3. Estrutura de Diretórios Sugerida
```text
~/phonebox-integrations/whatsapp/
├── package.json           # Dependências Node (@whiskeysockets/baileys, qrcode-terminal)
├── wpp_bridge.js          # Serviço contínuo que conecta ao WhatsApp e faz push pro PhoneBox
├── wpp_action.py          # Script chamado pelos atalhos do PhoneBox (abrir/responder)
├── auth_info_baileys/     # Pasta criada automaticamente com a sessão autenticada
└── widget_wpp.html        # Código HTML/CSS/JS para o widget Custom HTML
```

---

## 4. Implementação Passo a Passo

### Passo 1: Instalação das Dependências Node.js
No terminal do Linux, inicialize o projeto e instale o Baileys:
```bash
mkdir -p ~/phonebox-integrations/whatsapp
cd ~/phonebox-integrations/whatsapp
npm init -y
npm install @whiskeysockets/baileys pino qrcode-terminal
```

---

### Passo 2: Serviço Bridge (`wpp_bridge.js`)
Mantém a sessão do WhatsApp ativa, grava o JSON de conversas recentes, atualiza o PhoneBox via `push` e expõe um endpoint local (`127.0.0.1:8766/reply`) para disparar respostas rápidas.

```javascript
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const pino = require('pino');
const fs = require('fs');
const http = require('http');

const STATE_FILE = '/tmp/phonebox_wpp.json';
const PHONEBOX_PUSH_URL = 'http://127.0.0.1:8765/api/push/whatsapp_recentes';
const INTERNAL_PORT = 8766;

const QUICK_REPLIES = {
  1: 'Já te respondo!',
  2: 'Estou em reunião agora, falo já.',
  3: 'Ok, combinado!',
  4: 'Pode me ligar?'
};

let recentChats = []; // Lista máxima de 15 conversas recentes
let sock = null;

async function syncPhoneBox() {
  const indexed = recentChats.map((chat, idx) => ({ ...chat, index: idx }));
  fs.writeFileSync(STATE_FILE, JSON.stringify(indexed, null, 2));

  try {
    await fetch(PHONEBOX_PUSH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: indexed })
    });
  } catch (err) {
    console.error('Erro ao enviar push para PhoneBox:', err.message);
  }
}

function upsertChat(jid, name, lastMessage, unread) {
  if (!jid.endsWith('@s.whatsapp.net')) return; // Ignora grupos e status
  const phone = jid.split('@')[0];
  recentChats = recentChats.filter(c => c.jid !== jid);
  recentChats.unshift({
    jid,
    phone,
    name: name || phone,
    lastMessage,
    unread,
    timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  });
  if (recentChats.length > 15) recentChats.pop();
  syncPhoneBox();
}

async function startWhatsApp() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth_info_baileys');

  sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: true
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === 'close') {
      const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      if (shouldReconnect) startWhatsApp();
    } else if (connection === 'open') {
      console.log('WhatsApp Bridge conectado ao PhoneBox!');
      syncPhoneBox();
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      if (!msg.message || msg.key.fromMe) continue;
      const jid = msg.key.remoteJid;
      const text = msg.message.conversation
        || msg.message.extendedTextMessage?.text
        || '[Mídia/Áudio]';
      upsertChat(jid, msg.pushName, text, true);
    }
  });
}

// Servidor HTTP interno para receber comandos de resposta rápida do wpp_action.py
http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/reply') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const { chatIndex, replyId } = JSON.parse(body);
        const chat = recentChats[chatIndex];
        const text = QUICK_REPLIES[replyId];

        if (chat && text && sock) {
          await sock.sendMessage(chat.jid, { text });
          chat.unread = false;
          chat.lastMessage = `Você: ${text}`;
          await syncPhoneBox();
        }
        res.writeHead(200);
        res.end('OK');
      } catch (e) {
        res.writeHead(400);
        res.end('Erro');
      }
    });
  } else {
    res.writeHead(404);
    res.end();
  }
}).listen(INTERNAL_PORT, '127.0.0.1');

startWhatsApp();
```
*Nota:* Na primeira execução (`node wpp_bridge.js`), escaneie o QR Code exibido no terminal usando seu celular (*Aparelhos conectados*).

---

### Passo 3: Script de Ações (`wpp_action.py`)
Decodifica os parâmetros numéricos enviados pelo widget.

```python
#!/usr/bin/env python3
import sys
import json
import subprocess
import urllib.request

STATE_FILE = "/tmp/phonebox_wpp.json"
BRIDGE_REPLY_URL = "http://127.0.0.1:8766/reply"

def main():
    if len(sys.argv) < 3:
        sys.exit(1)

    action = sys.argv[1]
    val = int(sys.argv[2])

    with open(STATE_FILE, "r", encoding="utf-8") as f:
        chats = json.load(f)

    if action == "open":
        chat = next((c for c in chats if c["index"] == val), None)
        if chat:
            url = f"https://web.whatsapp.com/send?phone={chat['phone']}"
            subprocess.Popen(["xdg-open", url])

    elif action == "reply":
        chat_index = val // 100
        reply_id = val % 100
        payload = json.dumps({"chatIndex": chat_index, "replyId": reply_id}).encode("utf-8")
        req = urllib.request.Request(
            BRIDGE_REPLY_URL,
            data=payload,
            headers={"Content-Type": "application/json"},
            method="POST"
        )
        urllib.request.urlopen(req, timeout=5)

if __name__ == "__main__":
    main()
```

---

### Passo 4: Configuração dos Atalhos (*Shortcuts*) no PhoneBox
No painel local do PhoneBox (`http://127.0.0.1:8765`), crie dois atalhos com suporte a número:

1. **ID:** `abrir_wpp` (`min: 0`, `max: 50`, `step: 1`)
   * **Comando:** `python3 /home/SEU_USUARIO/phonebox-integrations/whatsapp/wpp_action.py open {value}`
2. **ID:** `responder_wpp` (`min: 0`, `max: 5099`, `step: 1`)
   * **Comando:** `python3 /home/SEU_USUARIO/phonebox-integrations/whatsapp/wpp_action.py reply {value}`

---

### Passo 5: Código do Widget (`widget_wpp.html`)
Adicione um widget **Custom HTML**, defina a *Push key* como `whatsapp_recentes` e cole:

```html
<!DOCTYPE html>
<html>
<head>
<style>
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    margin: 0; padding: 8px; background: transparent; color: #f1f5f9;
  }
  .chat-card {
    background: rgba(255, 255, 255, 0.06);
    border-radius: 8px; padding: 8px; margin-bottom: 8px;
    border-left: 3px solid transparent;
  }
  .chat-card.unread { border-left-color: #25d366; }
  .header { display: flex; justify-content: space-between; align-items: center; cursor: pointer; }
  .name { font-size: 13px; font-weight: 600; }
  .time { font-size: 10px; color: #94a3b8; }
  .msg {
    font-size: 12px; color: #cbd5e1; margin: 4px 0 6px 0;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer;
  }
  .replies { display: flex; gap: 4px; flex-wrap: wrap; }
  .btn-reply {
    background: rgba(37, 211, 102, 0.15); color: #4ade80;
    border: 1px solid rgba(37, 211, 102, 0.3); border-radius: 4px;
    font-size: 10px; padding: 3px 6px; cursor: pointer;
  }
  .btn-reply:active { background: #25d366; color: #000; }
</style>
</head>
<body>
  <div id="chats">Aguardando mensagens...</div>

  <script>
    const REPLIES = [
      { id: 1, label: "Já respondo" },
      { id: 2, label: "Em reunião" },
      { id: 3, label: "Combinado" },
      { id: 4, label: "Pode ligar?" }
    ];

    function render(data) {
      const el = document.getElementById("chats");
      const items = (data && data.items) ? data.items : [];
      if (items.length === 0) {
        el.innerHTML = "<div style='color:#94a3b8;font-size:12px;'>Nenhuma conversa recente.</div>";
        return;
      }
      el.innerHTML = items.map(chat => `
        <div class="chat-card ${chat.unread ? 'unread' : ''}">
          <div class="header" onclick="openChat(${chat.index})">
            <span class="name">${chat.name}</span>
            <span class="time">${chat.timestamp}</span>
          </div>
          <div class="msg" onclick="openChat(${chat.index})">${chat.lastMessage}</div>
          <div class="replies">
            ${REPLIES.map(r => `
              <button class="btn-reply" onclick="sendReply(${chat.index}, ${r.id})">${r.label}</button>
            `).join("")}
          </div>
        </div>
      `).join("");
    }

    function openChat(idx) {
      if (window.phonebox) window.phonebox.run("abrir_wpp", idx);
    }

    function sendReply(chatIdx, replyId) {
      const encoded = (chatIdx * 100) + replyId;
      if (window.phonebox) window.phonebox.run("responder_wpp", encoded);
    }

    window.addEventListener("phonebox:data", (e) => {
      if (e.detail && e.detail.push && e.detail.push.whatsapp_recentes) {
        render(e.detail.push.whatsapp_recentes);
      }
    });

    if (window.phonebox && window.phonebox.data && window.phonebox.data.push) {
      render(window.phonebox.data.push.whatsapp_recentes);
    }
  </script>
</body>
</html>
```

---

## 5. Execução Contínua como Serviço (`systemd`)
Para que a ponte do WhatsApp inicie automaticamente junto com o seu usuário no Linux, crie `~/.config/systemd/user/phonebox-wpp.service`:

```ini
[Unit]
Description=PhoneBox WhatsApp Bridge
After=network.target

[Service]
WorkingDirectory=/home/SEU_USUARIO/phonebox-integrations/whatsapp
ExecStart=/usr/bin/node /home/SEU_USUARIO/phonebox-integrations/whatsapp/wpp_bridge.js
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
```

Ative o serviço com:
```bash
systemctl --user daemon-reload
systemctl --user enable --now phonebox-wpp.service
```

---

## 6. Boas Práticas e Segurança
* **Uso moderado:** Bibliotecas baseadas no protocolo Web (`Baileys`) não são oficiais. Mantenha o uso restrito a respostas manuais e pontuais na sua conta pessoal para evitar bloqueios.
* **Privacidade:** Como o `/tmp/phonebox_wpp.json` guarda o trecho da última mensagem localmente, certifique-se de que apenas o seu usuário tem acesso de leitura caso compartilhe a máquina.
