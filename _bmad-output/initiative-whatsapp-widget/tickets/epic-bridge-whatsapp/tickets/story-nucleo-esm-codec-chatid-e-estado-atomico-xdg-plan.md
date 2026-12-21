---
title: 'Núcleo ESM, codec chatId e estado atômico XDG'
type: feature
ticket: 1
created: '2026-12-21'
status: built
baseline_revision: '61d4f0f15c8447bca11c45741af98e4d0fda5a30'
route: full
route_source: auto
risk: medium
review: 'quick'
review_source: 'pinned'
lenses_ran: ['quick']
review_loop_iteration: 0
context:
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
  - _bmad-output/research/phonebox-baileys-integracao.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Traces:** E01-REQ-01, E01-REQ-02, E01-REQ-03, E01-REQ-04, INV-1, INV-3, INV-5, OKR-2, OKR-3

**Problem:** O repositório ainda não possui a base Node.js 20+ ESM nem os módulos compartilhados de configuração, codificação numérica (`chatId * 100 + replyId`) e persistência privada XDG (`0700`/`0600`). Sem esse núcleo determinístico, a bridge (`1.2`), o socket `/reply` (`1.3`), o widget (`2.x`) e o dispatcher (`3.1`) não compartilham contrato estável contra *race conditions* de destinatário e vazamento de estado em `/tmp`.

**Approach:** Criar `package.json` ESM (`engines.node >= 20`, `@whiskeysockets/baileys >= 7.2.4`, `pino`, `qrcode-terminal`) e três módulos zero-dep (`src/config.mjs`, `src/codec.mjs`, `src/state.mjs`), com leitura de `~/.config/phonebox-wpp/replies.json` (`AD-9`), alocador monotônico de `chatId` e escrita atômica `0700`/`0600`, validados com `node --test`.

## Boundaries & Constraints

**Always:**
- `INV-1`: Every tracked conversation (personal `@s.whatsapp.net`/`@lid` or group `@g.us`) receives a persistent monotonic integer `chatId` (`1..9_999_999`), never reused after eviction.
- `INV-3`: State and auth paths live under `${XDG_STATE_HOME:-~/.local/state}/phonebox-wpp/` (`0700` dir, `0600` files), written atomically via temp file + `rename`.
- `INV-5`: Package uses `"type": "module"`, `engines.node >= 20`, and `@whiskeysockets/baileys >= 7.2.4`.
- `AD-7` / `AD-9`: Limit queue to 15 chats (`name <= 64` chars, `lastMessage <= 140` chars); load quick replies from `${XDG_CONFIG_HOME:-~/.config}/phonebox-wpp/replies.json` with default fallback (`1: já te respondo`, `2: to em reunião agr, já retorno`, `3: ok, fechou`, `4: Me liga pfvr`).

**Never:**
- Never store state or temporary files under `/tmp` or inside the Git workspace.
- Never use positional array indices `0..14` as chat identifiers.
- Never implement Baileys socket connection or push HTTP (`1.2`), Unix socket `/reply` (`1.3`), widget HTML (`2.1`/`2.2`), CLI dispatcher (`3.1`), or LLM adapter (`4.1`) in this story.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| E01-REQ-01 | Encode/decode valid reply | `encodeReply(12, 1)` / `decodeReply(1201)` | `1201` / `{ chatId: 12, replyId: 1 }` | No error expected |
| E01-REQ-01 | Encode/decode AI reserved IDs | `encodeReply(12, 90)` / `decodeReply(1293)` | `1290` / `{ chatId: 12, replyId: 93 }` | No error expected |
| E01-REQ-01 | Out-of-range / non-integer | `decodeReply(100)`, `decodeReply(-5)`, `decodeReply(1.5)`, `encodeReply(0, 1)`, `encodeReply(1, 100)` | Throws `RangeError` (encode) / returns `null` (decode) | Explicit rejection, no silent truncation |
| E01-REQ-02 | Atomic save permissions | `saveState(state)` with temp `XDG_STATE_HOME` | Dir mode `0700`, `state.json` mode `0600`, no `.tmp` left | Temp file unlinked on write failure |
| E01-REQ-03 | Monotonic allocation & cap | Upsert 18 distinct JIDs, then re-upsert an evicted JID | `chats.length === 15`, `nextChatId === 20` (never reuses evicted ID) | Preserves most recent 15 |
| E01-REQ-04 | Corrupt `state.json` | File contains `{invalid` or wrong schema | Backs up to `state.json.corrupt.<ts>` (`0600`) and returns `{ version: 1, nextChatId: 1, chats: [] }` | Never crashes startup |
| AD-9 | Custom vs missing `replies.json` | Missing or invalid JSON vs valid array of 4 items | Falls back to 4 default replies cleanly or returns validated custom replies | Invalid entries ignored/fallback |

</frozen-after-approval>

## Code Map

- `package.json` -- New ESM manifest (`"type": "module"`, `engines.node >= 20`, `scripts.test = "node --test"`, deps: `@whiskeysockets/baileys >= 7.2.4`, `pino`, `qrcode-terminal`).
- `src/config.mjs` -- New shared XDG paths (`getPaths(env)`), limits (`MAX_CHATS=15`, `MAX_NAME_LEN=64`, `MAX_MSG_LEN=140`), `DEFAULT_QUICK_REPLIES`, `loadQuickReplies(env)` reading `replies.json`.
- `src/codec.mjs` -- New pure numeric codec (`encodeReply`, `decodeReply`, `isValidChatId`, `isValidReplyId`, `isValidE164Phone`, `buildWhatsAppUrl`) with zero external deps.
- `src/state.mjs` -- New atomic XDG store (`createEmptyState`, `loadState`, `saveState`, `upsertChat`, `findChatById`, `findChatByJid`) using `node:fs` only.
- `tests/codec.test.mjs` -- New unit tests for codec boundaries, race-safe IDs, E.164 phone/URL validation.
- `tests/state.test.mjs` -- New unit tests for `0700`/`0600` atomic writes, 15-chat cap, monotonic `chatId`, truncation, corrupt backup, and `loadQuickReplies`.

## Tasks & Acceptance

**Execution:**
- [x] `package.json` -- Create ESM package manifest with `engines.node >= 20`, `scripts.test`, and pinned deps (`@whiskeysockets/baileys >= 7.2.4`, `pino`, `qrcode-terminal`) without modifying `LICENSE` or `.gitignore` -- Establishes `INV-5` and single-runtime Node ESM baseline.
- [x] `src/config.mjs` -- Implement `getPaths(env)`, limits, `DEFAULT_QUICK_REPLIES`, and `loadQuickReplies(env)` with safe fallback -- Centralizes XDG paths (`INV-3`) and editable replies (`AD-9`).
- [x] `src/codec.mjs` -- Implement `encodeReply`, `decodeReply`, `isValidChatId`, `isValidReplyId`, `isValidE164Phone`, and `buildWhatsAppUrl` -- Enforces `E01-REQ-01` and `INV-1` deterministically.
- [x] `src/state.mjs` -- Implement `createEmptyState`, `loadState` (with corrupt backup), `saveState` (atomic `0700`/`0600`), `upsertChat` (monotonic `chatId`, cap 15, truncation), and lookup helpers -- Enforces `E01-REQ-02`, `E01-REQ-03`, `E01-REQ-04`, `INV-1`, `INV-3`.
- [x] `tests/codec.test.mjs` & `tests/state.test.mjs` -- Unit-test every I/O Matrix scenario using `node:test` and isolated temp XDG directories -- Proves `OKR-2` and `OKR-3` deterministically.

**Acceptance Criteria:**
- E01-REQ-01 (OKR-2): WHEN `encodeReply` or `decodeReply` executes, the module shall map `chatId * 100 + replyId` deterministically and reject out-of-range inputs.
- E01-REQ-02 (OKR-3): WHEN `saveState` writes `state.json`, the store shall create `$XDG_STATE_HOME/phonebox-wpp/` (`0700`) and replace `state.json` atomically with mode `0600`.
- E01-REQ-03: WHEN a new 1:1 chat enters the queue, the store shall assign a never-reused `chatId` and keep at most 15 chats.
- E01-REQ-04: IF `state.json` contains invalid JSON, THEN the store shall back up the corrupt file and initialize an empty state safely.

## Implementation Notes

- Implementação concluída com 17 testes unitários passando (`node --test`); 3 achados da revisão `quick` (duplicatas/limite e validação completa de `ChatEntry` em `isValidStateSchema`, e preservação de `name`/`lastMessage` sob `null`/vazio em `upsertChat`) foram corrigidos e revalidados.

## Plan Change Log

## Review Triage Log

### Pass 1 (`quick`) — verdicts: 1 high, 2 medium, 0 low, 0 false, 0 maybe-false
- `src/state.mjs` (`isValidStateSchema` duplicates & cap) | verdict: `medium` | route: `patch` | evidence: Verified `isValidStateSchema` does not reject duplicate `chatId`, duplicate `jid`, or `chats.length > MAX_CHATS`, allowing `INV-1`/`E01-REQ-03` violations from malformed `state.json`.
- `src/state.mjs` (`isValidStateSchema` field types) | verdict: `medium` | route: `patch` | evidence: Verified `isValidStateSchema` only checks `chatId`/`jid` and accepts missing/wrong-typed `phone`, `name`, `lastMessage`, `isGroup`, `unread`, `updatedAt` instead of triggering `E01-REQ-04` corrupt backup.
- `src/state.mjs` (`upsertChat` null overwrites) | verdict: `high` | route: `patch` | evidence: Verified `input.name !== undefined` / `input.lastMessage !== undefined` lets `null` (or empty `name`) wipe existing `name`/`lastMessage` to `''` during updates (e.g. Baileys messages lacking `pushName`).

## Design Notes

- Accept an optional `env = process.env` parameter in `getPaths(env)` and `loadQuickReplies(env)` so unit tests isolate `XDG_STATE_HOME`, `XDG_CONFIG_HOME`, and `XDG_RUNTIME_DIR` without mutating global `process.env`.
- Atomic write in `saveState`: `fs.mkdirSync(dir, { recursive: true, mode: 0o700 })`, `fs.chmodSync(dir, 0o700)`, write `${stateFile}.${process.pid}.${Date.now()}.tmp` with `{ mode: 0o600 }`, `fs.chmodSync(tmp, 0o600)`, then `fs.renameSync(tmp, stateFile)`.
- `upsertChat` matches existing entries by `jid` (updating preview/name/phone/isGroup/unread/updatedAt and moving to index 0 while preserving `chatId`, deriving `isGroup = jid.endsWith('@g.us')`); new entries receive `state.nextChatId++`.

## Verification

**Commands:**
- `node --test tests/codec.test.mjs tests/state.test.mjs` -- expected: all tests pass with exit code `0`, zero failures, zero leftover `.tmp` files.
- `npm test` -- expected: runs `node --test` and exits `0`.
