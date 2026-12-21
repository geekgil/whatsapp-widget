<!-- bmad:context -->
<!-- Verified 2026-12-21 against b14ba32. Managed by bmad-project-context; edits inside this block are replaced on refresh. Keep anything you want preserved outside the markers. -->

## whatsapp-widget

Local WhatsApp Web bridge and Custom HTML widget for PhoneBox on Linux. Node.js 20+ ESM (`@whiskeysockets/baileys >= 7.2.4`). Planning and tickets live in `_bmad-output/initiative-whatsapp-widget/`.

## Policy

- License is `MITNC-1.0` (`LICENSE`); never alter or remove `LICENSE`.
- Never commit WhatsApp sessions, keys, `.env*`, or `*.sock` files; runtime state lives only under `$XDG_STATE_HOME/phonebox-wpp/` (`0700` dir, `0600` files), never `/tmp`.
- Never bind TCP port `8766` (collides with PhoneBox Agent Wi-Fi/LAN HTTPS); internal IPC uses `$XDG_RUNTIME_DIR/phonebox-wpp/bridge.sock` (`0600`).
- Never send outbound WhatsApp messages or LLM calls automatically in the background; every send or suggestion (`replyId = 90..93`) requires an explicit user tap.

## Where things are

- Shared paths, limits, and `replies.json` loader: `src/config.mjs`
- Numeric shortcut codec (`chatId * 100 + replyId`) and E.164 URL guard: `src/codec.mjs`
- Atomic XDG state store and monotonic `chatId` allocator: `src/state.mjs`
- Editing PhoneBox integration or Baileys v7 behavior? Read `_bmad-output/research/phonebox-baileys-integracao.md` and `_bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md` first.

## Running and verifying

- Requires Node.js `>= 20.0.0` (verified with `node --test`); pass `env` objects to `getPaths(env)`, `loadQuickReplies(env)`, `loadState(env)`, and `saveState(state, env)` in tests instead of mutating `process.env`.

## Conventions that differ from defaults

- Conversations (personal `@s.whatsapp.net`/`@lid` and groups `@g.us`) are keyed by persistent monotonic `chatId` (`1..9_999_999`), never positional array indices; `replyId` `90..99` is reserved for on-demand LLM suggestions.
- PhoneBox shortcut IDs must use hyphens (`abrir-wpp`, `responder-wpp`), separate `cmd` and `args`, and unquoted `{value}` (underscores are stripped by `Config.Slug()`).
- Widget HTML must be a fragment (no `<!DOCTYPE html>`), subscribe via `window.phonebox.on('push', ...)` reading `entry.data`, set `overflow-y: auto; touch-action: pan-y`, and never use `innerHTML` or inline `onclick`.

## Known pitfalls

- Baileys `<= 7.2.1` has critical advisory `GHSA-gr39-hf76-ppfv`, and `v7` is ESM-only without `printQRInTerminal`; always render `qr` from `connection.update` and keep `@whiskeysockets/baileys >= 7.2.4`.
- `isValidStateSchema` in `src/state.mjs` rejects duplicate `chatId`/`jid`, `chats.length > 15`, and invalid field types; keep `upsertChat` aligned with those invariants so `saveState` never writes a file `loadState` treats as corrupt.

<!-- /bmad:context -->
