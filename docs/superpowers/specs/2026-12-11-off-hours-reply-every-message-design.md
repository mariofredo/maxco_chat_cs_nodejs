# Off-hours reply on every customer message — design (short)

Repo `maxco_chat_cs_nodejs` · 11 Dec 2026 · changes one rule of [2026-12-07-cs-off-hours-reply-design.md](2026-12-07-cs-off-hours-reply-design.md)

## Intent

A customer who writes to Customer Support while it is closed should get the automatic reply every time they write, not only on the first message of the closed period. The reply stays in the customer's language (`country_code`: id_ID, en_US, zh_CN, zh_HK; English as the fallback), which already works.

Why (user, 2026-12-11): the user prefers a reply to every message over one per closed period. The user was asked what they saw that made once per period feel wrong and answered only that they prefer this behavior.

## Today

- `sendOffHoursReply` (`src/services/offHoursService.ts`) replies to a customer message in a Customer Support chat (`category_id = 1`) while CS is closed, but only if the chat has no `system` message with `metadata.type 'off_hours'` created since the start of the current closed period. The check and the insert run under a lock on the chat row, so two messages arriving together store one reply.
- `closedPeriodStart` (`src/utils/offHours.ts`) gives the start of that period; the service uses it both as "is CS closed" and as the cut-off for the check.
- The language comes from `list_chats.user_country_code`, which `sendMessage` updates from the message's `country_code` before the reply is built. Unchanged here.

## Goals

- Every customer message stored in a Customer Support chat while CS is closed gets the reply right after it, in that chat, in the language of the customer's country code.
- Same text, `system` message shape (`metadata {"type":"off_hours"}`), rooms and push (title "Customer Support") as today.

## Non-goals

- No new setting, no SQL change, no change to the hours, the switch (`off_hours_reply_enabled`), the texts or the language rules.
- No throttle or per-burst guard. A burst (three photos in a row) gets one reply each.
- Sales and Promotion chats, holidays, CS online status: still out, as before.
- No data fix: replies already stored stay as they are.

## Approaches

1. **Reply every time, code only.** Picked by the user. Remove the "already replied this period?" check and the chat-row lock. No SQL, no partner step.
2. Reply every time, with a `list_chat_config` mode (`every` / `once`): lets the client go back with an `UPDATE`, but needs a new SQL file and another round trip to partners, for a setting nobody asked for.
3. At most one reply per N minutes: calms bursts but is not "every time", and needs a setting plus SQL.

## Design

- **Service**: in `sendOffHoursReply`, keep the guards (customer message, category 1, switch on, hours valid, CS closed now) and the message insert, emit and push. Drop the period lookup and the `SELECT … FOR UPDATE` transaction; the message was just stored, so the chat exists and a plain insert is enough.
- **"CS closed now"** becomes `!isCsOpen(hours, now)`. `closedPeriodStart` is then unused by the service: the builder removes it and its unit tests if nothing else uses it, or leaves it if something does (builder's call).
- **Burst behaviour** (my reading of the user's "1"): each message in a burst gets its own reply, sent without waiting for the others, so order between replies is not guaranteed but they are identical.
- **Failure handling** unchanged: fire-and-forget from `send_message`, errors only logged, the customer's message and push never wait.
- **Tests** (`test-db/off-hours-reply.test.ts`): replace "second message in the same period gets no reply" with "every customer message in a closed period gets a reply"; remove "a reply from an earlier period does not count" and "two calls at once store one reply" (both only make sense with the check). Keep the rest. Add one case: three messages in a row give three replies.
- **Docs and comments**, present behavior only, no change history (the client docs rule): the app and CRM guides (`docs/integration-guide-*.md`, `docs/live-chat-update-*.md`), `deploy/DEPLOYMENT.md`, `deploy/DATABASE.md`, the comments and row descriptions in `deploy/sql/13_dbchanges_202612071000.sql`, `sql/dbchanges_202612071000.sql` and `deploy/schema.sql`, and the code comments in `src/` say "once per closed period"; they will say "every customer message outside the hours". A DB that already ran 13 keeps the old row description text (INSERT IGNORE): cosmetic, no SQL.
- **Not edited**: the 2026-12-07 spec and plan stay as the record of the first version. `dist/` is untracked build output.
- **Release**: this is a code change after the 1.1.4 build. 1.1.4 needs a new preprod source zip and image (and a new deploy kit if that was sent); the version number does not change unless the user says so.

## Calls made (not discussed)

- Burst replies are accepted (reading of "1").
- The lock is dropped rather than kept as a no-op.
- Version stays 1.1.4.
