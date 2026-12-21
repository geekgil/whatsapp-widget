---
title: "Product Brief — WhatsApp Widget para PhoneBox"
template: brief
label: "Product Brief"
version: 1.4.0
status: final
created: "2026-12-21"
updated: "2026-12-21"
mode: freeform
view: always
sources:
  - plano-whatsapp-widget.md
  - _bmad-output/research/phonebox-baileys-integracao.md
---

# Product Brief — WhatsApp Widget para PhoneBox

## Executive summary

O **WhatsApp Widget para PhoneBox** transforma um celular Android apoiado na mesa em um painel silencioso de triagem e resposta rápida para mensagens 1:1 do WhatsApp no Linux, sem tirar as mãos do teclado nem alternar janelas a todo momento. Conectado diretamente ao protocolo Web via **Baileys v7** (sem navegador oculto), o serviço local mantém uma fila segura das últimas 15 conversas diretas e publica atualizações instantâneas no **PhoneBox Agent** (`127.0.0.1:8765`), que as renderiza em um widget **Custom HTML** nativo.

Diferente de notificações efêmeras que somem na barra do sistema ou de clientes desktop pesados, o painel entrega **contexto contínuo de conversas não lidas** com quatro respostas prontas enviáveis com um único toque — além de um toque no cabeçalho do card para abrir a conversa direto no WhatsApp Web do PC. A concepção técnica já corrige 11 divergências críticas encontradas entre o rascunho inicial, o código real do `ersinkoc/phonebox` e o Baileys v7.2.4, destacando-se o uso de Unix domain socket (eliminando a colisão com a porta `8766` do PhoneBox), IDs numéricos monotônicos (impedindo responder à pessoa errada por *race condition*), suporte a JIDs `@lid` e renderização à prova de XSS.

A v1 foca exclusivamente em uso pessoal no Linux: triagem visual de mensagens diretas 1:1, respostas rápidas pré-configuradas, abertura segura no WhatsApp Web, resiliência de conexão via `systemd --user` e isolamento estrito dos dados em diretórios XDG (`0700`/`0600`). Grupos, mídia inline, envio de texto livre pelo celular e automações/bots ficam explicitamente fora do escopo para preservar leveza e reduzir risco de bloqueio da conta pessoal.

## Problem

Quem trabalha concentrado no Linux enfrenta um dilema constante com o WhatsApp:
- **Troca de contexto cara:** abrir a aba do WhatsApp Web ou pegar o celular principal a cada notificação quebra o fluxo de foco — e muitas mensagens só precisam de um aviso curto ("Já te respondo!", "Estou em reunião agora, falo já.").
- **Notificações transitórias:** pop-ups do sistema somem em poucos segundos e não oferecem uma visão persistente de quem está aguardando retorno.
- **Restrição real de segurança do PhoneBox:** o widget **Custom HTML** roda em `iframe sandbox="allow-scripts"` e os atalhos `phonebox.run(id, value)` aceitam **apenas números finitos** (bloqueando strings livres). Além disso, o rascunho técnico inicial tinha 11 falhas reais contra o `ersinkoc/phonebox` e o `@whiskeysockets/baileys` v7.2.4 que impediriam o widget de funcionar ou criariam risco de segurança/privacidade (ex.: responder ao contato errado e XSS via `innerHTML`).

## Solution

Uma integração local, leve e de runtime única (**Node.js 20+ ESM**) composta por três peças bem separadas:

1. **Bridge Local (`src/bridge.mjs`):** daemon `systemd --user` que conecta ao WhatsApp via **Baileys v7.2.4+**, mantém sessão e estado de forma privada em `~/.local/state/phonebox-wpp/` (`0700`/`0600`), resolve tanto JIDs `@s.whatsapp.net` quanto `@lid`, gerencia reconexão com backoff exponencial e publica o estado e as últimas 15 conversas diretas em `POST http://127.0.0.1:8765/api/push/whatsapp_recentes`.
2. **Widget Custom HTML (`widget/widget_wpp.html`):** fragmento HTML/CSS/JS enxuto para o PhoneBox que escuta `window.phonebox.on('push', ...)`, exibe status da conexão (`connected`, `reconnecting`, `qr_required`, `logged_out`), lista conversas com destaque visual para não lidas e renderiza tudo com `createElement` + `textContent` (zero `innerHTML`).
3. **Dispatcher de Ações (`bin/wpp-action.mjs`):** CLI Node.js sem dependências externas acionada pelos atalhos numéricos `abrir-wpp` (`chatId`) e `responder-wpp` (`chatId * 100 + replyId`). Valida o `chatId` persistente monotônico, abre `https://web.whatsapp.com/send?phone=...` via `xdg-open` (com fallback seguro para `@lid` sem telefone conhecido) ou envia a resposta rápida à bridge por **Unix domain socket** (`$XDG_RUNTIME_DIR/phonebox-wpp/bridge.sock`, modo `0600`).

## What makes it different

| Alternativa | Limitação prática | Ganho do WhatsApp Widget no PhoneBox |
|---|---|---|
| **WhatsApp Web no navegador** | Exige Alt+Tab, disputa espaço de tela e induz distração com grupos e feed completo. | Triagem silenciosa fora do monitor principal, só conversas diretas 1:1. |
| **Notificações desktop (GNOME/KDE)** | Desaparecem em segundos; sem fila persistente nem respostas rápidas integradas ao painel. | Fila viva das 15 últimas conversas + indicador de não lidas + 4 respostas de 1 toque. |
| **Bot/API oficial (Cloud API)** | Voltada para contas comerciais, cobra por conversa e não espelha a conta pessoal do dia a dia. | Custo zero, 100% local, sem servidor intermediário nem nuvem de terceiros. |
| **Rascunho inicial (`plano-whatsapp-widget.md`)** | Falha em tempo de execução contra PhoneBox e Baileys v7; usa porta `8766` em conflito e `chat_index` sujeito a *race condition*. | Contratos verificados no código real, runtime única Node ESM, Unix socket `0600`, `chatId` estável e DOM à prova de XSS. |

## Who it serves

- **Usuário primário:** **Gileade** (desenvolvedor/usuário avançado no Linux) que já usa o PhoneBox como painel de mesa com um celular Android e quer responder mensagens diretas rápidas sem interromper sessões de trabalho ou reuniões.
- **Público secundário:** qualquer usuário Linux da comunidade PhoneBox que queira instalar e operar o próprio widget localmente, sem depender de nuvem externa.
- **Não-usuários (fora de escopo):** equipes de suporte/atendimento multi-agente, automações de marketing/disparo em massa, ou usuários sem o PhoneBox Agent local.

## Success criteria

- **Latência ponta a ponta:** novas mensagens diretas aparecem no painel em até **3 segundos** após recebimento na bridge (meta **Good: ≤ 1,5 s**).
- **Integridade de destinatário:** **0% de respostas rápidas enviadas ao contato errado** mesmo quando uma nova mensagem chega imediatamente antes do toque (garantido estruturalmente por `chatId` monotônico persistente).
- **Segurança local e XSS:** nenhuma execução de HTML/JS vindo de texto de mensagem no iframe; zero exposição de estado/sessão em `/tmp` ou no repositório Git; zero conflito com a porta `8766` do PhoneBox.
- **Confiabilidade operacional:** reconexão automática após queda temporária de rede (com backoff exponencial) e estado real de conexão sempre visível no widget.

## Scope

### Dentro da v1
- Conexão única à conta pessoal do WhatsApp via `@whiskeysockets/baileys >= 7.2.4` (ESM, Node 20+), com QR code no terminal no primeiro pareamento.
- Fila das **15 conversas 1:1 mais recentes** (ignorando grupos `@g.us`, broadcasts/status e canais `@newsletter`), com suporte a `@s.whatsapp.net` e `@lid`.
- Atualização de leitura/envio quando o usuário responde pelo celular ou navegador (`fromMe`).
- **4 respostas rápidas** pré-configuradas e enviáveis com 1 toque pelo widget.
- Abertura segura da conversa no navegador padrão via `xdg-open`.
- Widget Custom HTML escuro, rolável (`overflow-y: auto; touch-action: pan-y`), acessível e resiliente a XSS, exibindo estados de conexão (`connected`, `reconnecting`, `qr_required`, `logged_out`).
- IPC local via Unix domain socket (`0600`), estado atômico em XDG (`0700`/`0600`) e serviço `systemd --user` com detecção real do binário `node`.
- Testes automatizados leves para codec numérico, resolução LID/PN, truncamento/payload (`< 64 KiB`), validação de URL e renderização segura.

### Fora da v1 (Não-objetivos)
- Grupos (`@g.us`), comunidades, canais (`@newsletter`) e Status/Broadcasts.
- Texto livre digitado pelo celular (bloqueado por segurança em `phonebox.run(id, value)`).
- Exibição/download de áudio, imagens, vídeos ou figurinhas inline (apenas rótulo `[Mídia]`, `[Áudio]`, etc.).
- Respostas automáticas (bots), disparo em massa ou integração com LLM (risco de banimento da conta pessoal).
- UI web dedicada para editar frases de respostas rápidas (configuráveis via arquivo local na v1; evolução possível em v2).
- Empacotamento como plugin nativo do PhoneBox (`PLUGINS-DESIGN.md` estágio 2 ainda não suporta backend/bridge externa).

## Vision

No curto prazo (v1), o widget entrega triagem e resposta rápida confiável para o dia a dia no Linux com código mínimo, seguro e testável. No médio prazo (v2+), com base no feedback de uso real, o projeto pode evoluir de forma modular para: (a) arquivo de configuração amigável para personalizar respostas rápidas e contatos prioritários; (b) pareamento opcional por código de 8 dígitos no terminal; (c) filtro "apenas não lidas" e silenciamento temporário direto no card; e (d) migração futura para o sistema de plugins nativo do PhoneBox quando a especificação de estágio 2 (`backend`/`bridge`) estiver disponível.

### Suposições (Execução Headless)
- **[ASSUMPTION: runtime-unica]** Adotada **Node.js ESM** também para `bin/wpp-action.mjs` (substituindo o `wpp_action.py` do plano inicial) para eliminar uma segunda runtime e compartilhar `config`/`codec` sem duplicação. Confirmar após o almoço se prefere manter Python no action script.
- **[ASSUMPTION: frases-rapidas]** Mantidas as 4 respostas rápidas exatas do `plano-whatsapp-widget.md` (`1: Já te respondo!`, `2: Estou em reunião agora, falo já.`, `3: Ok, combinado!`, `4: Pode me ligar?`).
- **[ASSUMPTION: chave-push]** Mantida a chave `whatsapp_recentes` em `POST http://127.0.0.1:8765/api/push/whatsapp_recentes` (válida pela regex `PushStore.cs:405`).
- **[ASSUMPTION: limite-conversas]** Mantido limite de 15 conversas recentes e preview truncado em 140 caracteres (garantindo payload muito abaixo de `64 KiB`).
