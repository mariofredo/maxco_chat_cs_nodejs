# Automatic reply outside Customer Support hours — design (short)

Repo `maxco_chat_cs_nodejs` · 7 Dec 2026

## Intent

Customers should know when Customer Support is available. When a customer writes to CS while CS is closed, the server answers right away with a fixed automatic message, so the customer knows the reply comes in the next working hours.

Text (given by the user, used word for word):

> Halo, terima kasih telah menghubungi Customer Support Maxco Futures. Layanan kami tersedia 08.00–23.00 WIB (Senin–Jumat). Saat ini di luar jam operasional — pesan Anda akan dibalas pada jam kerja berikutnya.

## Today

- A customer message reaches the server only through the socket event `send_message` (`src/sockets/chatSocket.ts`) → `chatService.sendMessage`, which routes it (a closed CS ticket opens a new one), stores it and returns the payload with the final `chat_id` and `chat_data` (incl. `category_id`; 1 = Customer Support).
- The server already writes one automatic message: the auto-close notice (`src/services/autoCloseService.ts`). It is stored in `list_messages` with `sender_type 'system'`, `sender_id 'system'`, `sender_name 'Maxco Customer Support'`, `metadata {"type":"auto_close"}`, sent as `new_message` to room `chat_<id>`, and pushed with title `CS_PUSH_TITLE` ("Customer Support").
- `system` messages do not count as a CS reply: the CRM Waiting / Assigned lists only look at `sender_type = 'admin'` (`src/services/crmChatService.ts`), and auto-close only fires when the latest message is from an admin.
- Settings live in `list_chat_config` (`config_key` / `config_value VARCHAR(255)`), read on every use, so a change applies without a restart (`max_waiting_minutes`, `auto_close_minutes`, `auto_close_message`).
- The database session runs in UTC (`SET time_zone = '+00:00'`); the container `TZ` is for log times only.
- The integration guides tell the app and the CRM to render `sender_type 'system'` "as the Automated message bubble (`metadata.type === 'auto_close'`)".

## Goals

- A customer message stored in a Customer Support chat (`category_id = 1`) while CS is closed gets the automatic message right after it.
- CS is open Monday–Friday, 08.00 until 23.00 WIB (Asia/Jakarta, UTC+7). Closed: weekdays before 08.00 and from 23.00, all of Saturday and Sunday.
- **Once per closed period, per chat** (picked by the user): the first customer message in a closed period gets the reply; later messages in the same period get none. A closed period runs from an operating day's 23.00 until the next operating day's 08.00, so Friday 23.00 → Monday 08.00 is one period.
- The chat stays in the CRM Waiting list and CS answers it in the morning as usual; auto-close is not affected.

## Non-goals

- National holidays (user's choice): a holiday weekday counts as a normal operating day.
- Sales and Promotion chats.
- Taking CS online status into account (see Calls made).
- Changing the CRM list preview: like the auto-close notice, the automatic reply shows as `last_message` of the chat.

## Approaches

1. **Server replies when the message arrives.** Picked by the user. After a customer message is stored outside hours, the server stores the automatic message and sends it at once, the same way auto-close does: in history, visible in the CRM, no app release if the app already renders every `system` message.
2. A background job that looks for unanswered off-hours messages every minute: replies up to a minute late, more moving parts, no gain.
3. A banner in the app showing the hours: needs app work and a release, is not a message, and the CRM and chat history never see it.

## Design

- **Settings** (new rows in `list_chat_config`, read on every check):
  - `off_hours_reply_enabled` — `1` on, anything else off.
  - `cs_open_time` `08:00`, `cs_close_time` `23:00` — WIB, `HH:MM`.
  - `cs_open_days` `1,2,3,4,5` — ISO weekdays, Monday = 1.
  - `off_hours_reply_message` — the text above (207 characters, fits `VARCHAR(255)`).
  - Missing, invalid or unreadable settings → no automatic reply (log a warning), same as auto-close.
- **Pure helpers** (no database, testable): parse the settings; given a moment, say whether CS is open in Asia/Jakarta; if closed, give the start of the current closed period (the latest operating day's close time at or before that moment).
- **When**: in `send_message`, after the customer's message is delivered (`deliverSentMessage`), only when `sender_type` is `user`, `chat_data.category_id` is 1, the feature is on and CS is closed now. Any content type (text or file) counts.
- **Once per period, never twice**: store the reply only if the chat has no `system` message with `metadata.type 'off_hours'` created at or after the period start. Two messages arriving together must not produce two replies: do the check and the insert under a lock on the chat row (or an equivalent guard).
- **The message**: `sender_type 'system'`, `sender_id 'system'`, `sender_name 'Maxco Customer Support'`, `content_type 1`, `metadata {"type":"off_hours"}`, `created_at NOW()` (after the customer's message). Emit `new_message` with the same fields as the auto-close notice to the same rooms the customer's message went to: `chat_<id>`, plus `user_<user_id>` when the message was moved to a new ticket (`previous_chat_id` set, see `deliverSentMessage`), so the customer's other devices get it too. Then a push to the chat's user with title `CS_PUSH_TITLE`. A failure here is logged and never fails the customer's own message.
- **SQL**: `deploy/sql/13_dbchanges_<timestamp>.sql` (+ the same file in `sql/` for existing handovers) inserts the five rows, shipped with `off_hours_reply_enabled = 0`. Partners run it by hand, like the other files. `deploy/schema.sql` gets the same rows, as it did for the auto-close settings.
- **Tests**: helper cases (unit, `test/`, `npm test`) in WIB around the edges — Mon–Fri 07:59 closed, 08:00 open, 22:59 open, 23:00 closed; Saturday and Sunday closed; period start for Tue 02:00 → Mon 23:00, Sat 10:00 → Fri 23:00, Mon 07:59 → Fri 23:00, Tue 23:30 → Tue 23:00; a server running in UTC gives the same answers. Service (database tests, `test-db/`, `npm run test:db`): a second customer message in the same period stores no second reply; a message in the next period does; a Sales chat never gets one.
- **Docs**: integration guides for the app and the CRM — new `system` message type `off_hours`; render every `system` message, whatever its `metadata.type`. `DEPLOYMENT.md` §5 (new SQL file, how to switch it on) and `DATABASE.md` (the new settings).

## Calls made (not discussed)

- **Customer Support chats only**: the text names Customer Support.
- **Clock only**: CS online status is ignored, because a CRM tab left open overnight would switch the reply off. A CS agent still working at 23.10 cannot stop it.
- **Ships switched off** (`off_hours_reply_enabled = 0`): switch it on with one SQL update once the app and the CRM confirm they render a `system` message whose type is not `auto_close`.
- **Per chat** means per ticket: if a customer's message opens a new CS ticket in the same night, that ticket gets the reply too (rare).
- **Push** is sent like other CS messages.
- **Text and hours are separate settings**: the text states the hours, so changing the hours means changing the text too.
- **Rooms**: the reply follows the customer's message to the same rooms, including the user room after a move to a new ticket (found in the builder check).

## Left to the builder

- File names for the helpers and the service (e.g. `src/utils/offHours.ts`, `src/services/offHoursService.ts`).
- How the closed-period start is computed in Asia/Jakarta (fixed UTC+7 is fine: Indonesia has no daylight saving).
- The exact guard against two replies (row lock, conditional insert, or both).
