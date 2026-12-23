# WhatsApp Widget para PhoneBox

Widget **Custom HTML** para o [PhoneBox](https://github.com/ersinkoc/phonebox) no Linux que exibe até 15 conversas diretas 1:1 do WhatsApp e permite abrir a conversa no navegador ou enviar respostas rápidas com um toque pelo celular.

**Status:** concepção concluída e pronta para aprovação (`bmad-build` pronto para iniciar pelo Épico 1, Story 1).

## Índice da Concepção (BMAD Method v7)

- **Plano original:** [plano-whatsapp-widget.md](plano-whatsapp-widget.md)
- **Pesquisa técnica (PhoneBox + Baileys v7.2.4):** [_bmad-output/research/phonebox-baileys-integracao.md](_bmad-output/research/phonebox-baileys-integracao.md)
- **Product Brief:** [brief-whatsapp-widget.md](_bmad-output/initiative-whatsapp-widget/brief-whatsapp-widget/brief-whatsapp-widget.md) · [visão interativa HTML](_bmad-output/initiative-whatsapp-widget/brief-whatsapp-widget/brief-whatsapp-widget.html)
- **Initiative PRD:** [prd-whatsapp-widget.md](_bmad-output/initiative-whatsapp-widget/prd-whatsapp-widget/prd-whatsapp-widget.md)
- **UX Quick Spec:** [ux-quick-whatsapp-widget.md](_bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/ux-quick-whatsapp-widget.md) · [EXPERIENCE.md](_bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/EXPERIENCE.md) · [mockup interativo HTML](_bmad-output/initiative-whatsapp-widget/ux-quick-whatsapp-widget/mockups/widget-preview.html)
- **Architecture Spine:** [arch-spine-whatsapp-widget.md](_bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md)
- **Iniciativa:** [initiative-whatsapp-widget.md](_bmad-output/initiative-whatsapp-widget/initiative-whatsapp-widget.md)

### Épicos e Stories (100% rastreados, `spec_lint`: 0 findings)

1. **Épico 1 — Bridge WhatsApp Baileys v7 e Push para o PhoneBox:** [epic-bridge-whatsapp.md](_bmad-output/initiative-whatsapp-widget/tickets/epic-bridge-whatsapp/epic-bridge-whatsapp.md)
   - `1.1` [Núcleo ESM, codec chatId e estado atômico XDG](_bmad-output/initiative-whatsapp-widget/tickets/epic-bridge-whatsapp/tickets/story-nucleo-esm-codec-chatid-e-estado-atomico-xdg.md)
   - `1.2` [Bridge Baileys v7 com QR, LID/PN, backoff e push PhoneBox](_bmad-output/initiative-whatsapp-widget/tickets/epic-bridge-whatsapp/tickets/story-bridge-baileys-v7-com-qr-lid-pn-backoff-e-push-phonebox.md) (`hitl`)
   - `1.3` [IPC Unix socket 0600 para respostas rápidas (/reply)](_bmad-output/initiative-whatsapp-widget/tickets/epic-bridge-whatsapp/tickets/story-ipc-unix-socket-0600-para-respostas-rapidas-reply.md)
2. **Épico 2 — Widget Custom HTML no Painel PhoneBox:** [epic-widget-painel.md](_bmad-output/initiative-whatsapp-widget/tickets/epic-widget-painel/epic-widget-painel.md)
   - `2.1` [Fragmento Custom HTML, assinatura push real e lista XSS-safe](_bmad-output/initiative-whatsapp-widget/tickets/epic-widget-painel/tickets/story-fragmento-custom-html-assinatura-push-real-e-lista-xss-safe.md)
   - `2.2` [Ações abrir-wpp e responder-wpp, debounce e teste de consistência](_bmad-output/initiative-whatsapp-widget/tickets/epic-widget-painel/tickets/story-acoes-abrir-wpp-e-responder-wpp-debounce-e-teste-de-consiste.md)
3. **Épico 3 — Dispatcher de Ações e Operação Linux (`systemd --user`):** [epic-acoes-e-operacao-linux.md](_bmad-output/initiative-whatsapp-widget/tickets/epic-acoes-e-operacao-linux/epic-acoes-e-operacao-linux.md)
   - `3.1` [Dispatcher `bin/wpp-action.mjs` (open E.164/LID e reply via socket)](_bmad-output/initiative-whatsapp-widget/tickets/epic-acoes-e-operacao-linux/tickets/story-dispatcher-bin-wpp-action-mjs-open-e-164-lid-e-reply-via-soc.md)
   - `3.2` [Empacotamento `systemd --user`, snippet PhoneBox e `install.sh`](_bmad-output/initiative-whatsapp-widget/tickets/epic-acoes-e-operacao-linux/tickets/story-empacotamento-systemd-user-snippet-phonebox-e-install-sh.md) (`hitl`)
4. **Épico 4 — Sugestões de Resposta Sob Demanda (LLM Agnóstico):** [epic-sugestoes-llm.md](_bmad-output/initiative-whatsapp-widget/tickets/epic-sugestoes-llm/epic-sugestoes-llm.md)
   - `4.1` [Adaptador agnóstico `src/llm-suggest.mjs` e `replyId 90..93` na bridge](_bmad-output/initiative-whatsapp-widget/tickets/epic-sugestoes-llm/tickets/story-adaptador-agnostico-src-llm-suggest-mjs-e-replyid-90-93-na-b.md)
   - `4.2` [Botão `✨ Sugerir` e 3 opções XSS-safe no widget (`opt-in`)](_bmad-output/initiative-whatsapp-widget/tickets/epic-sugestoes-llm/tickets/story-botao-sugerir-e-3-opcoes-xss-safe-no-widget-opt-in.md)

## Integração com WhatsApp Web PWA (`PWAsForFirefox`)

Quando o WhatsApp Web está instalado via `PWAsForFirefox` (`firefoxpwa`), o dispatcher `bin/wpp-action.mjs` detecta automaticamente o app em `${XDG_DATA_HOME:-~/.local/share}/firefoxpwa/config.json` (com fallback automático para `xdg-open` caso não exista):

- **Contatos 1:1 com E.164**: executa `firefoxpwa site launch <siteId> --url https://web.whatsapp.com/send?phone=<E164>`, navegando na aba única da PWA já aberta e trazendo a janela para frente.
- **Grupos (`@g.us`) e `@lid` sem telefone**: executa `firefoxpwa site launch <siteId>` sem `--url`, focando a janela existente sem recarregar a página.
- **Hook de janela única (`ops/firefoxpwa-boot.sys.mjs`)**: o `./ops/install.sh` instala o hook em `<perfil-pwa>/chrome/user/boot.sys.mjs` para ajustar `firefoxpwa.launchType` de `0` (nova janela) para `3` (foco na existente) e garantir foco + navegação na mesma aba em deep-links.

Para **links `https://web.whatsapp.com/` clicados fora do widget** no Firefox principal:

1. O `./ops/install.sh` registra `https://web.whatsapp.com/` em `enabled_url_handlers` do app PWA.
2. No Firefox principal, faça uma única vez: clique no ícone da extensão **PWAsForFirefox** -> aba de engrenagem **Configurações** -> marque **Iniciar automaticamente aplicativos web em URLs correspondentes** e aceite a permissão solicitada.

## Licença

Distribuído sob a licença **MIT + NO CLAUDE (`MITNC-1.0` / `LicenseRef-MITNC-1.0`)** — veja [LICENSE](LICENSE).

## Processo de Desenvolvimento

- **BMAD Method v7** (`core-tools` + `method`): ideação, pesquisa técnica, PRD, UX, arquitetura e quebra em épicos/stories. Para revisar e iniciar a implementação, abra o chat e peça `bmad` ou `bmad-build` na Story `1.1`.
- **Ponytail** (`/ponytail-review`, `/ponytail-audit`): revisão de código enxuta sob demanda (habilitado como plugin do Antigravity, sem `AGENTS.md` fixo para não conflitar com os fluxos de facilitação do BMAD).
