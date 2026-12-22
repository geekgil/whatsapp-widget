---
title: 'IPC Unix socket 0600 para respostas rápidas (/reply)'
type: feature
ticket: 3
created: '2026-12-22'
status: built
baseline_revision: '4550530356aa2eb2eed8bbce3aed37aa2fdf46ef'
route: full
risk: high
review: 'quick'
lenses_ran: ['quick']
review_loop_iteration: 0
context:
  - _bmad-output/initiative-whatsapp-widget/arch-spine-whatsapp-widget/arch-spine-whatsapp-widget.md
  - _bmad-output/research/phonebox-baileys-integracao.md
---

## Intent

**Traces:** E01-REQ-12, E01-REQ-13, INV-1, INV-2, INV-8, OKR-2, OKR-3

**Problem:** `src/bridge.mjs` já mantém `state.json` com `chatId` monotônico e publica em `POST /api/push/whatsapp_recentes`, mas ainda não expõe o canal IPC local `POST /reply` sobre Unix domain socket `0600` (`$XDG_RUNTIME_DIR/phonebox-wpp/bridge.sock` com fallback em `$XDG_STATE_HOME/phonebox-wpp/bridge.sock`) para enviar respostas rápidas sem colidir com a porta `8766` do PhoneBox.

**Approach:** Adicionar servidor HTTP sobre Unix domain socket (`node:http` + `node:net`) em `src/bridge.mjs` com limpeza segura de socket órfão, diretório `0700`, arquivo de socket `0600`, limite de payload de `1 KiB`, validação determinística de `{ chatId, replyId }` contra `loadQuickReplies(env)` e `findChatById(state, chatId)`, envio via `sock.sendMessage(chat.jid, { text })`, atualização imediata de estado/push e cobertura completa de testes integrados e de corrida em `tests/bridge.test.mjs`.

## Boundaries & Constraints

**Always:**
- `INV-1`: Resolve recipient strictly via `findChatById(state, chatId)` so concurrent incoming messages never shift the target JID.
- `INV-2`: Listen exclusively on `paths.socketPath` (`AF_UNIX`) with directory `0700` and socket mode `0600`, never binding TCP port `8766` or any TCP port.
- `INV-8`: Send outbound WhatsApp messages only on valid `POST /reply` requests when `status === 'connected'`.
- Reject bodies `> 1024` bytes with HTTP `413` and routes/methods other than `POST /reply` with HTTP `404`.
- Log structured events (`reply_sent`, `reply_rejected`, `reply_send_failed`) without message text, contact names, JIDs, or phone numbers.

**Never:**
- Never unlink a directory, symlink, or active live socket belonging to another running bridge instance.
- Never implement `bin/wpp-action.mjs` (`3.1`) or LLM `replyId 90..93` (`4.1`) in this story.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| E01-REQ-12 | Race-safe reply delivery | Maria (`chatId=2`) arrives right before `POST /reply { chatId: 1, replyId: 1 }` | `sock.sendMessage` called with João's `jid` (`chatId=1`), `unread=false`, `lastMessage="Você: ..."`, state saved & pushed, HTTP `200 { ok: true }` | None |
| E01-REQ-13 | Unknown/evicted `chatId` | `POST /reply { chatId: 999, replyId: 1 }` | HTTP `404 { ok: false, code: "NO_CHAT" }`, `sendMessage` not called | Safe rejection |
| E01-REQ-13 | Unknown `replyId` or malformed JSON | `POST /reply { chatId: 1, replyId: 99 }` or `{invalid` | HTTP `400 { ok: false, code: "BAD_REPLY" \| "BAD_REQUEST" }`, `sendMessage` not called | Safe rejection |
| E01-REQ-13 | Disconnected / reconnecting bridge | Bridge in `reconnecting` / `qr_required` / `logged_out` | HTTP `503 { ok: false, code: "DISCONNECTED" }`, `sendMessage` not called | Safe rejection |
| INV-2 | Body > 1 KiB or wrong route | `POST /reply` with 2 KiB payload or `GET /reply` | HTTP `413` / `404` `{ ok: false, code: "BAD_REQUEST" }` | Safe rejection |
| INV-2 | Permissions & orphan cleanup | Stale `bridge.sock` present before startup | Orphan removed, new `bridge.sock` has mode `0600` (`runtimeDir` `0700`), zero TCP ports bound | Throws `EADDRINUSE` if live bridge already listening |

## Code Map

- `src/bridge.mjs` -- Add `MAX_IPC_BODY_BYTES = 1024`, orphan Unix socket cleanup, `startIpcServer()` (auto-started on `connect()`, kept alive across reconnects, closed & unlinked on `stop()`), and `POST /reply` handler.
- `tests/bridge.test.mjs` -- Add Unix socket client helper and integration tests covering `E01-REQ-12` (concurrent arrival race), `E01-REQ-13` (`404 NO_CHAT`, `400 BAD_REPLY`/`BAD_REQUEST`, `503 DISCONNECTED`), `413`/`404` guards, orphan socket cleanup, `0600` permissions, and zero TCP listener verification.

## Tasks & Acceptance

**Execution:**
- [x] `src/bridge.mjs` -- Implement Unix domain socket `/reply` server (`0700` dir, `0600` sock, orphan cleanup, `<= 1 KiB` body guard, `handleReplyCommand`, lifecycle cleanup on `stop()`).
- [x] `tests/bridge.test.mjs` -- Add integration tests over real temporary Unix domain sockets for all `E01-REQ-12`, `E01-REQ-13`, and `INV-2` scenarios.
- [x] Run `npm test` and review diff against all invariants.

**Acceptance Criteria:**
- E01-REQ-12 (OKR-2): WHEN `POST /reply` arrives on `bridge.sock` with valid `{ chatId, replyId }`, the bridge shall send the reply text to that `chatId`'s canonical `jid`, clear `unread`, persist state, push to PhoneBox, and return HTTP `200 { ok: true }`.
- E01-REQ-13 (OKR-2, OKR-3): IF `chatId` is missing, `replyId` is unknown, JSON is malformed, body exceeds `1 KiB`, route differs from `POST /reply`, or the socket is disconnected, THEN `/reply` shall return `404`/`400`/`413`/`503` without sending any WhatsApp message.
- INV-2 (OKR-3): WHEN the bridge IPC server listens, `bridge.sock` shall have mode `0600` inside a `0700` directory with zero TCP listeners.

## Implementation Notes

- Servidor IPC HTTP sobre Unix domain socket implementado em `src/bridge.mjs` (`0700` `runtimeDir`, `0600` `bridge.sock`, detecção de socket órfão vs socket ativo, limite `1 KiB` com `Connection: close`, e zero listener TCP), validado com 33 testes automatizados passando.

## Review Triage Log

### Pass 1 (`quick`) — verdicts: 0 high, 3 medium, 0 low
- `src/bridge.mjs` (`handleReplyCommand` eviction race) | verdict: `medium` | route: `patch` | evidence: Checked `findChatById(state, chat.chatId)` after `await sock.sendMessage` so an evicted chat is never resurrected with a new `chatId` (`INV-1`).
- `src/bridge.mjs` (`handleIpcRequest` oversized stream) | verdict: `medium` | route: `patch` | evidence: Destroy request stream on `res.finish` with `connection: close` after HTTP `413` instead of draining unbounded streams.
- `src/bridge.mjs` (`probeLiveUnixSocket` hang guard) | verdict: `medium` | route: `patch` | evidence: Added `300 ms` probe timeout so a wedged socket backlog cannot stall startup indefinitely.

## Verification

**Automated:**
- `npm test` (33 passing tests across 6 suites including concurrent arrival race over real Unix domain socket).
