---
title: "EXPERIENCE — WhatsApp Widget para PhoneBox"
status: final
updated: "2026-12-21"
---

# EXPERIENCE — WhatsApp Widget para PhoneBox

Este arquivo é o contrato canônico de experiência do widget `widget/widget_wpp.html` dentro do **Custom HTML** do PhoneBox.

## Surfaces and layout {#surfaces-and-layout}

- **Host:** `iframe.html-frame` com `sandbox="allow-scripts"` e `referrerpolicy="no-referrer"`, precedido pelo `HTML_PRELUDE` do PhoneBox (`overflow: hidden` no `html, body`).
- **Estratégia de scroll:** envolver todo o widget em um container `.pb-wpp-root` flex column com `height: 100vh; overflow: hidden;` contendo:
  1. `.pb-wpp-bar` fixa no topo (`flex: 0 0 auto`): indicador compacto de status + contador de conversas não lidas.
  2. `.pb-wpp-list` rolável (`flex: 1 1 auto; overflow-y: auto; touch-action: pan-y;`).
- **Sem wrapper completo:** o código do widget contém apenas `<style>`, marcação e `<script>` (nunca `<!DOCTYPE html>` duplicado).

## Connection states {#connection-states}

O banner `.pb-wpp-bar` reflete exatamente o campo `data.status` vindo de `phonebox.data.push.whatsapp_recentes.data`:

- `connected`: ponto verde (`#25d366`), texto `WhatsApp conectado` (e badge `N não lidas` quando `N > 0`). Botões de resposta ativos.
- `reconnecting`: barra com fundo âmbar translúcido (`rgba(245, 158, 11, 0.16)`), texto `Reconectando ao WhatsApp...`. Botões de resposta desabilitados (`disabled`), abertura do WhatsApp Web permanece permitida quando houver `phone` válido.
- `qr_required`: banner âmbar, texto `Pareie no terminal (QR Code)`. Botões de resposta desabilitados.
- `logged_out`: banner vermelho translúcido (`rgba(239, 68, 68, 0.18)`), texto `Sessão desconectada. Reautentique no PC.`. Botões de resposta desabilitados.
- Ausência de envelope (`undefined` ou `data` nulo): texto neutro `Aguardando dados do PhoneBox...`.

## Chat card anatomy {#chat-card-anatomy}

Cada item de `data.items` gera um `.chat-card` (com `dataset.chatId = String(chat.chatId)`):

- **Borda de estado:** `3px solid #25d366` quando `chat.unread === true`, senão `3px solid transparent`.
- **Área clicável de abertura (`.chat-open`):** `<button type="button">` sem estilo pesado contendo:
  - Linha superior: nome do contato (`.name`, `font-weight: 600`, `13px`, `overflow: hidden; text-overflow: ellipsis; white-space: nowrap`) + horário (`.time`, `10.5px`, `#94a3b8`, `HH:MM`).
  - Linha inferior: prévia da última mensagem (`.msg`, `12px`, `#cbd5e1`, até 2 linhas com `-webkit-line-clamp: 2`).
  - Toque dispara `window.phonebox.run('abrir-wpp', chat.chatId)`.
- **Segurança obrigatória:** todo texto (`chat.name`, `chat.lastMessage`, `chat.timestamp`) é inserido exclusivamente via `textContent`. Nunca usar `innerHTML`, `outerHTML`, `insertAdjacentHTML` ou atributos `onclick`.

## Quick reply interaction {#quick-reply-interaction}

- **Linha de respostas (`.replies`):** 4 botões `<button type="button" class="btn-reply">` com `flex-wrap: wrap; gap: 6px` (ou grade 2×2 em larguras `<= 280px`).
- **Mapeamento padrão v1 (dinâmico via `data.quickReplies`):**
  - `1` → etiqueta `Já respondo` → texto `"já te respondo"`
  - `2` → etiqueta `Em reunião` → texto `"to em reunião agr, já retorno"`
  - `3` → etiqueta `Fechou` → texto `"ok, fechou"`
  - `4` → etiqueta `Me liga` → texto `"Me liga pfvr"`
  - *Nota de configuração:* o widget **Custom HTML** do PhoneBox (`widgets.json:54`) não permite adicionar campos customizados na tela de Settings. Por isso, a bridge lê `~/.config/phonebox-wpp/replies.json` e publica `data.quickReplies` para o widget renderizar dinamicamente — editar esse único arquivo atualiza rótulos e textos enviados sem recolar o HTML.
- **Ação e proteção contra toque duplo:**
  - Ao tocar em `(chatId, replyId)`, valida inteiros positivos (`chatId >= 1 && replyId >= 1 && replyId <= 99`) e chama `window.phonebox.run('responder-wpp', chatId * 100 + replyId)`.
  - Aplica trava visual temporária (`data-sending="1"`, texto `Enviando...`, botão `disabled`) por `1500 ms` — ou até novo push chegar atualizando o card.
  - Note que o PhoneBox aplica *throttle* adicional de `300 ms` por shortcut ID e `4 req/s` no agente.
- **Imunidade a reordenação:** mesmo que outro contato envie mensagem no instante do toque e o card mude de posição na lista, o listener fechado sobre `chat.chatId` sempre envia o `chatId` original.
- **Sugestões sob demanda via LLM (opcional, `E04`):** quando `data.aiEnabled === true`, cada card exibe um botão discreto `✨ Sugerir` (`replyId = 90`). Ao tocar, o botão exibe `Gerando...` (`disabled`) e, quando o push retornar `chat.aiSuggestions` (até 3 frases curtas), elas aparecem logo abaixo como botões selecionáveis (`replyId = 91, 92, 93`). Tocar em uma opção envia via `responder-wpp` (`chatId * 100 + replyId`); se chegar nova mensagem nesse chat, as sugestões somem automaticamente. Se `aiEnabled` for `false` ou ausente, o botão `✨` não aparece.

## Microcopy and accessibility {#microcopy-and-accessibility}

- **Alvos de toque:** altura mínima de `30px` nos botões de resposta rápida (espaçamento `6px` entre eles) e área confortável (`>= 44px` somados) na linha de abrir conversa, pensada para toque no celular apoiado na mesa.
- **Contraste:** texto principal `#eef2f6` sobre superfícies escuras (`>= 10:1`), metadados `#94a3b8` (`>= 5:1`), botões `#4ade80` sobre `rgba(37, 211, 102, 0.14)`.
- **Semântica e acessibilidade:** `<button type="button">` nativos com `aria-label` claro (ex.: `Abrir conversa com João` e `Responder "Já respondo" para João`) e `aria-live="polite"` na barra de status da conexão.
- **Segurança contra XSS:** nenhum conteúdo externo entra em `aria-label` como HTML — `setAttribute('aria-label', ...)` e `textContent` apenas.
