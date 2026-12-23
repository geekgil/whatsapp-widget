# WhatsApp Widget para PhoneBox

Widget **Custom HTML** e bridge local para o [PhoneBox](https://github.com/ersinkoc/phonebox) no Linux. Exibe suas conversas recentes do WhatsApp direto no painel do PhoneBox e permite abrir o chat no PC ou enviar respostas rápidas (inclusive com sugestões opcionais de IA) com um toque.

## Funcionalidades

- **Painel em tempo real:** exibe até 15 conversas recentes (contatos 1:1 e grupos) com prévia da última mensagem, contador de não lidas e ações rápidas para dispensar ou limpar a lista.
- **Abrir no PC com 1 toque:** abre a conversa direto no WhatsApp Web pelo navegador padrão (`xdg-open`) ou na janela única do PWA via `PWAsForFirefox`.
- **Respostas rápidas configuráveis:** responda sem sair do que está fazendo usando mensagens pré-definidas em `~/.config/phonebox-wpp/replies.json`.
- **Sugestões de resposta com IA (opcional e sob demanda):** botão `✨ Sugerir` compatível com Google Gemini e qualquer API `openai-compatible` (OpenAI, Groq, OpenRouter, Ollama local, etc.). Nenhuma chamada de IA ou envio de mensagem acontece automaticamente em segundo plano — tudo exige toque explícito.
- **Personalização do seu estilo de escrita:** a IA pode imitar seu jeito de escrever usando um perfil em `~/.config/phonebox-wpp/style.json`, gerado manualmente ou importado do histórico exportado do WhatsApp.
- **100% local e seguro:** sessão, estado e socket Unix (`0600`) ficam isolados nos diretórios XDG do usuário (`0700`), sem servidores intermediários e com serviço `systemd --user` protegido (`UMask=0077`, `NoNewPrivileges=true`, `PrivateTmp=true`).

## Como funciona

```text
WhatsApp Web ──(Baileys v7)──▶ src/bridge.mjs ──(HTTP push)──▶ PhoneBox Agent (127.0.0.1:8765)
                                     ▲                                      │
                             Unix socket 0600                               ▼
                                     │                         Widget HTML no PhoneBox
                             bin/wpp-action.mjs ◀──(shortcuts)──────────────┘
                                     │
                                     └──(open)──▶ WhatsApp Web (PWAsForFirefox / xdg-open)
```

1. A bridge (`src/bridge.mjs`) mantém a conexão com o WhatsApp Web via `@whiskeysockets/baileys` e envia atualizações da lista de conversas para o PhoneBox local.
2. O widget (`widget/widget_wpp.html`) recebe os eventos em tempo real e renderiza as conversas com proteção contra XSS.
3. Ao tocar em uma ação no widget, o PhoneBox aciona os shortcuts `abrir-wpp` ou `responder-wpp`, executando `bin/wpp-action.mjs` localmente.

## Pré-requisitos

- Linux com `systemd --user` e sessão gráfica (X11 ou Wayland)
- [PhoneBox](https://github.com/ersinkoc/phonebox) instalado e rodando no computador
- **Node.js `>= 20.0.0`**
- `xdg-utils` (`xdg-open`) ou `PWAsForFirefox` (`firefoxpwa`) para abrir conversas no navegador

## Instalação

### 1. Clone o repositório e instale as dependências

```bash
git clone <url-do-repositorio> whatsapp-widget
cd whatsapp-widget
npm install
```

### 2. Execute o script de instalação

```bash
./ops/install.sh
```

O script prepara o ambiente sem modificar seu `config.json` do PhoneBox:

- Cria os diretórios XDG com permissão `0700`.
- Instala o serviço em `~/.config/systemd/user/phonebox-wpp.service`.
- Gera o snippet de shortcuts pronto para copiar em `~/.config/phonebox-wpp/phonebox-shortcuts.json`.
- Se detectar o WhatsApp Web instalado via `PWAsForFirefox`, configura automaticamente o hook de janela única e o handler de URL.

### 3. Faça o primeiro pareamento via QR Code

```bash
node src/bridge.mjs
```

Escaneie o QR Code exibido no terminal pelo aplicativo do WhatsApp (**Aparelhos conectados → Conectar aparelho**). Assim que conectar, pressione `Ctrl+C` para encerrar o processo interativo.

### 4. Configure o PhoneBox

1. Abra `~/.config/PhoneBox/config.json` e adicione os dois shortcuts (`abrir-wpp` e `responder-wpp`) gerados em `~/.config/phonebox-wpp/phonebox-shortcuts.json`.
2. No painel do PhoneBox, crie um novo widget do tipo **Custom HTML** e cole o conteúdo de [`widget/widget_wpp.html`](widget/widget_wpp.html).

### 5. Ative o serviço em segundo plano

```bash
systemctl --user daemon-reload
systemctl --user enable --now phonebox-wpp.service
```

## Configuração e Personalização

### Respostas rápidas

Por padrão, o widget oferece 4 respostas rápidas (`Já respondo`, `Em reunião`, `Ok, fechou` e `Me liga`). Para personalizar, crie `~/.config/phonebox-wpp/replies.json` com IDs inteiros entre `1` e `89`:

```json
[
  { "id": 1, "label": "Já respondo", "text": "já te respondo" },
  { "id": 2, "label": "Em reunião", "text": "to em reunião agr, já retorno" },
  { "id": 3, "label": "Ok, fechou", "text": "ok, fechou" },
  { "id": 4, "label": "Me liga", "text": "Me liga pfvr" }
]
```

> Os IDs `90` a `99` são reservados para sugestões de IA e ações internas do widget.

### Sugestões de resposta com IA (opcional)

O recurso de IA vem desativado por padrão. Para ativar o botão `✨ Sugerir`, crie o arquivo `~/.config/phonebox-wpp/llm.env` (permissão `0600`) com as variáveis do provedor desejado e reinicie o serviço.

**Exemplo com Google Gemini:**

```env
LLM_PROVIDER=gemini
LLM_MODEL=gemini-2.5-flash-lite
LLM_API_KEY=sua-chave-aqui
LLM_TEMPERATURE=0.4
```

**Exemplo com API OpenAI-compatible (OpenAI, Groq, OpenRouter, etc.):**

```env
LLM_PROVIDER=openai-compatible
LLM_BASE_URL=https://api.openai.com/v1
LLM_MODEL=gpt-4o-mini
LLM_API_KEY=sua-chave-aqui
```

**Exemplo com modelo local (Ollama):**

```env
LLM_PROVIDER=openai-compatible
LLM_BASE_URL=http://127.0.0.1:11434/v1
LLM_MODEL=llama3.2
```

*(Para endereços loopback como `127.0.0.1` ou `localhost`, `LLM_API_KEY` é opcional.)*

Depois de salvar o arquivo, aplique a alteração:

```bash
chmod 0600 ~/.config/phonebox-wpp/llm.env
systemctl --user restart phonebox-wpp.service
```

### Personalizar o estilo de escrita da IA

Você pode ensinar a IA a responder no seu tom de duas formas:

- **Manualmente:** copie [`ops/style.example.json`](ops/style.example.json) para `~/.config/phonebox-wpp/style.json` e ajuste `tone`, `rules`, `avoid` e `examples`.
- **Importando conversas exportadas do WhatsApp (`.txt`):**

```bash
# Liste os nomes dos participantes no arquivo exportado
node bin/import-style.mjs conversa.txt

# Gere seu perfil de estilo (use --dry-run para pré-visualizar antes de salvar)
node bin/import-style.mjs --me "Seu Nome" conversa.txt
```

### Integração com WhatsApp Web PWA (`PWAsForFirefox`)

Quando o WhatsApp Web está instalado via `PWAsForFirefox` (`firefoxpwa`), o dispatcher `bin/wpp-action.mjs` detecta automaticamente o app em `${XDG_DATA_HOME:-~/.local/share}/firefoxpwa/config.json` (com fallback automático para `xdg-open` caso não exista):

- **Contatos 1:1 com telefone (E.164):** executa `firefoxpwa site launch <siteId> --url https://web.whatsapp.com/send?phone=<E164>`, navegando na aba única da PWA já aberta e trazendo a janela para frente.
- **Grupos (`@g.us`) e contatos `@lid` sem telefone:** executa `firefoxpwa site launch <siteId>` sem `--url`, focando a janela existente sem recarregar a página.
- **Hook de janela única (`ops/firefoxpwa-boot.sys.mjs`):** instalado pelo `./ops/install.sh` em `<perfil-pwa>/chrome/user/boot.sys.mjs` para evitar a abertura de janelas duplicadas.

Para que links `https://web.whatsapp.com/` clicados fora do widget no Firefox principal também abram na PWA:

1. O `./ops/install.sh` já registra `https://web.whatsapp.com/` em `enabled_url_handlers`.
2. No Firefox principal, faça uma única vez: clique no ícone da extensão **PWAsForFirefox** → **Configurações** → marque **Iniciar automaticamente aplicativos web em URLs correspondentes** e aceite a permissão.

## Operação e Solução de Problemas

### Comandos úteis

```bash
# Verificar status do serviço
systemctl --user status phonebox-wpp.service

# Acompanhar logs em tempo real
journalctl --user -u phonebox-wpp.service -f

# Reiniciar após alterar configurações
systemctl --user restart phonebox-wpp.service

# Rodar a suíte de testes
npm test
```

### Variáveis de ambiente opcionais

- `PHONEBOX_BASE_URL`: URL do PhoneBox Agent (padrão: `http://127.0.0.1:8765`).
- `LOG_LEVEL`: nível de log da bridge (`info`, `debug`, `warn`, `error`).

### Onde ficam os arquivos

| Finalidade | Caminho padrão |
| --- | --- |
| Respostas rápidas | `~/.config/phonebox-wpp/replies.json` |
| Configuração de IA | `~/.config/phonebox-wpp/llm.env` |
| Perfil de estilo da IA | `~/.config/phonebox-wpp/style.json` |
| Snippet de shortcuts | `~/.config/phonebox-wpp/phonebox-shortcuts.json` |
| Sessão WhatsApp e estado | `~/.local/state/phonebox-wpp/` (`auth/`, `state.json`, `style-memory.json`) |
| Socket IPC local | `$XDG_RUNTIME_DIR/phonebox-wpp/bridge.sock` |

### Refazer o pareamento do WhatsApp

Se a sessão expirar ou for desconectada pelo celular:

```bash
systemctl --user stop phonebox-wpp.service
rm -rf ~/.local/state/phonebox-wpp/auth
node src/bridge.mjs
# Escaneie o novo QR Code, encerre com Ctrl+C e inicie o serviço novamente:
systemctl --user start phonebox-wpp.service
```

## Estrutura do Projeto

- [`src/`](src/) — Bridge Baileys v7 (`bridge.mjs`), codec numérico (`codec.mjs`), estado atômico XDG (`state.mjs`), configuração (`config.mjs`), sugestões LLM (`llm-suggest.mjs`) e aprendizado de estilo (`style.mjs`, `style-import.mjs`).
- [`bin/`](bin/) — Dispatcher de ações do PhoneBox (`wpp-action.mjs`) e importador de estilo (`import-style.mjs`).
- [`widget/`](widget/) — Fragmento Custom HTML pronto para o PhoneBox (`widget_wpp.html`).
- [`ops/`](ops/) — Instalador (`install.sh`), unit `systemd --user`, template de shortcuts, exemplo de `style.json` e hook `PWAsForFirefox`.
- [`tests/`](tests/) — Testes automatizados usando `node --test`.

## Licença

Distribuído sob a licença **MIT + NO CLAUDE (`MITNC-1.0` / `LicenseRef-MITNC-1.0`)** — veja [LICENSE](LICENSE).
