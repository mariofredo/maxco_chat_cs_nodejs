# Customer Support hours set from the CRM, per day — design

Repo `maxco_chat_cs_nodejs` · 11 Dec 2026 · builds on [2026-12-07-cs-off-hours-reply-design.md](2026-12-07-cs-off-hours-reply-design.md) and [2026-12-11-off-hours-reply-every-message-design.md](2026-12-11-off-hours-reply-every-message-design.md)

> **Update 14 Dec 2026:** the admin key (`CHAT_ADMIN_API_KEY`, header `X-Admin-Key`) described below was removed before release. The save is guarded by the shared `X-API-Key` only, like every other CRM route. Wherever this document or its plan mentions the admin key, the CRM-server hop or `403`, read it as not built.

## Intent

The client wants to set the Customer Support days and hours themselves, from the CRM, without a partner running SQL. Each weekday has its own opening and closing time, and a weekday can be marked closed. When the hours change, the automatic off-hours reply must state the new hours by itself.

Why (user, 2026-12-11): the client asked to manage the CS schedule in the CRM; hours differ by day (for example a shorter Saturday) and some days are closed.

## Today

- The schedule is three rows in `list_chat_config`: `cs_open_time`, `cs_close_time` (`HH:MM`, WIB) and `cs_open_days` (ISO weekdays, `1,2,3,4,5`). One window applies to every open day. They are changed by SQL only; no endpoint writes `list_chat_config`.
- `src/utils/offHours.ts`: `parseCsHours` reads the three rows into `CsHours {openMinutes, closeMinutes, openDays}`; `isCsOpen(hours, at)` decides open/closed in WIB (UTC+7, no DST). `src/services/offHoursService.ts` reads the settings on every customer message (`readOffHoursSettings`), so a change applies without a restart, and sends the reply when CS is closed.
- The four reply texts (`off_hours_reply_message`, `_en_us`, `_zh_cn`, `_zh_hk`) contain the hours as fixed text, e.g. `08.00–23.00 WIB (Senin–Jumat)`, `08.00–23.00 WIB (Monday–Friday)`, `08.00–23.00 WIB（周一至周五）`, `08.00–23.00 WIB（星期一至星期五）`. Other texts use `{name}` / `{minutes}` placeholders (`src/utils/autoClose.ts`).
- `GET /api/chats/crm/config` returns `{ success, data: { maxWaitingMinutes } }`. All REST routes sit behind one shared `X-API-Key` (`CHAT_API_KEY`); the mobile app uses the same key. The server has no user identity on REST.
- SQL is run by partners by hand; `deploy/run-sql.sh` re-runs files 11 to 14 on every pass ("safe to repeat"); new deployments get `deploy/sql/` in order through `docker-entrypoint-initdb.d`. `deploy/schema.sql` is a snapshot kept in step with the SQL files. The compose file reads `deploy/.env` as a whole (`env_file`).
- `list_chat_config.config_value` is `VARCHAR(255) NOT NULL`, key is the primary key.

## Goals

- Every weekday has either one window (`open`–`close`, `HH:MM` WIB, same day, close after open) or is **closed** all day.
- The CRM can read the week and save it; the change applies to the next customer message, no restart.
- A closed weekday: CS is closed all day, so every customer message that day gets the off-hours reply (the rule from the every-message design), and the reply text does not list that day.
- The reply states the current schedule automatically, in the customer's language.
- A database left at the shipped values behaves exactly as before the change: same open/closed decisions, same reply text, byte for byte.
- The server works with the old three settings until the seven new rows exist, so the new image keeps working on a database that has not run file 15 yet.

## Non-goals

- Editing the on/off switch (`off_hours_reply_enabled`) or the reply texts from the CRM.
- Holidays and one-off dates; several windows in a day (lunch break); hours past midnight; a time zone other than WIB.
- Who saved a change: there is no user identity on REST, no audit trail (the table's `updated_at` is all there is).
- Any CRM screen: the CRM team builds it from the contract below. No change to the mobile app.
- Changing sales or promotion chats, the auto-close message, or the language rules.

## Constraints

- Settings stay in `list_chat_config`; values fit `VARCHAR(255)`; MySQL 8.0, also MariaDB 10.4+ (as the other SQL files).
- Partners run SQL by hand and `run-sql.sh` re-runs "safe to repeat" files each time: the new SQL file must be idempotent and must never overwrite a value a person set (CRM or SQL).
- Client docs (`deploy/*.md`, `docs/*.md`) describe the present behavior only: no change history, no known issues.
- **The new image must be the one that runs once file 15 has run.** The converted reply texts contain `{schedule}`; an older image would send it literally. The upgrade steps already stop the app while SQL runs (`DEPLOYMENT.md` §5) and then start it again; `docker compose start app` would restart the old container, so the step becomes `docker compose up -d` (with `APP_IMAGE` already set), which brings up the new image.
- `CHAT_ADMIN_API_KEY` is a new optional env var in `deploy/.env.example`; `docker-compose.yml` already passes the whole `.env`.

## Approaches

**Storage of the week.**
1. **Seven config rows, `cs_hours_1` … `cs_hours_7` (1 = Monday).** Picked by the user. Short values, editable in SQL like today, saved in one transaction, falls back to the old three rows when absent.
2. One JSON setting for the whole week: about 160 of 255 characters, unreadable in SQL, no room for a second window later.
3. A new table `list_cs_hours`: cleanest to query, but partners must create it before the code works, a bigger step than the usual config rows.

**Who may save.**
- (a) **A separate admin key** (`CHAT_ADMIN_API_KEY`, header `X-Admin-Key`) on the save call only. Picked by the user. Reading stays behind the normal key. The key is held by the CRM only, not by the mobile app.
- (b) The shared API key: nothing to configure, but anyone who extracts it from the mobile app could change CS hours.

**Reply text.**
- **Placeholder `{schedule}` in the four texts, filled by the server.** Picked by the user; same idea as `{name}` / `{minutes}`.
- Editing the four texts by hand in the CRM: more fields, and the texts can silently contradict the hours.

## Design

### Storage and reading

- Rows `cs_hours_1` … `cs_hours_7`, one per ISO weekday. Value: `HH:MM-HH:MM` (e.g. `08:00-23:00`) or `closed`. Surrounding spaces are ignored; `closed` is case-insensitive. Description: `Customer Support hours on <weekday>, WIB: HH:MM-HH:MM, or closed`.
- Reading the schedule (`readCsSchedule`, new service, read on every call):
  - none of the seven rows exists → build the week from `cs_open_time` / `cs_close_time` / `cs_open_days` (days in the list get the window, the others are closed), using the existing validation;
  - at least one exists → all seven must exist and be valid, otherwise the schedule is **unreadable**;
  - valid means: `closed`, or two valid `HH:MM` with open before close; and at least one weekday is open.
  - Unreadable (or a database error) → log a warning and treat as no schedule: no automatic reply, same rule as the other off-hours settings today.
- The off-hours settings read (`readOffHoursSettings`) uses this schedule instead of the three rows; `isCsOpen` takes the week and a moment and answers per weekday in WIB. Once the seven rows exist they are the source: the old three rows are kept but no longer read.

### `{schedule}` in the reply

- The server replaces every `{schedule}` in the chosen text. A text without the placeholder is sent as it is (a client-edited text keeps its fixed hours).
- Rendering depends on the text's language (`id_ID`, `en_US`, `zh_CN`, `zh_HK`; when the default text is used because the English text is empty, it is the Indonesian one, so `id_ID`). Hours are written `08.00–23.00 WIB`.
- Open days are grouped by identical window, groups ordered by their first weekday. Inside a group, three or more consecutive weekdays are written as a range (`Senin–Jumat`, `Monday–Friday`, `周一至周五`, `星期一至星期五`), other days are listed (`Senin, Rabu, Jumat`; `、` in Chinese); a group of all seven days is written `setiap hari` / `every day` / `每天`. Closed days are not named.
- **One group:** `<hours> (<days>)` (Chinese: full-width parentheses `（…）`). **Several groups:** `<days> <hours>` joined with `, ` (Chinese `，`).
- Required outputs (tests pin them):
  - Mon–Fri `08:00-23:00`, others closed → `08.00–23.00 WIB (Senin–Jumat)`, `08.00–23.00 WIB (Monday–Friday)`, `08.00–23.00 WIB（周一至周五）`, `08.00–23.00 WIB（星期一至星期五）`, so the shipped texts, after conversion, are byte-identical to today's.
  - Mon–Fri `08:00-23:00`, Sat `09:00-13:00` → `Senin–Jumat 08.00–23.00 WIB, Sabtu 09.00–13.00 WIB`; `Monday–Friday 08.00–23.00 WIB, Saturday 09.00–13.00 WIB`.
  - Mon, Wed, Fri alike → `08.00–23.00 WIB (Senin, Rabu, Jumat)`.
  - All seven alike → `08.00–23.00 WIB (setiap hari)`.

### API

- `GET /api/chats/crm/config` returns `data: { maxWaitingMinutes, csHours }` (additive; an older CRM ignores `csHours`). `csHours` is an array of seven `{ "day": 1..7, "open": "HH:MM" | null, "close": "HH:MM" | null }`, Monday first, `null`/`null` for a closed day; `null` instead of the array when the stored schedule is unreadable. It is returned whatever the on/off switch says.
- `PUT /api/chats/crm/cs-hours`, body `{ "csHours": [ …seven entries as above… ] }`, replaces the whole week.
  - Valid: exactly seven entries, one per day 1 to 7; each entry has `open` and `close` both `null` (closed) or both valid `HH:MM` (`00:00` to `23:59`) with `open` before `close`; at least one open day. Anything else → `400 { success: false, message }` naming the first problem, nothing written.
  - The seven rows are written in one transaction (insert, or update when present); the response is `200 { success: true, data: { csHours } }` with what was stored.
  - Two saves at once: the last one wins; the week is never half written.
- **Admin key**: the PUT needs header `X-Admin-Key` equal to env `CHAT_ADMIN_API_KEY` (constant-time compare, like `CHAT_API_KEY`). Not set or blank on the server → `403` with a message saying saving is disabled; missing or wrong key → `401`. The shared `X-API-Key` check still runs first. No other route changes.

### SQL file 15 and deployment files

- `deploy/sql/15_dbchanges_202612111000.sql` and the copy for existing handovers `sql/dbchanges_202612111000.sql`; idempotent, safe to repeat:
  1. seeds `cs_hours_1…7` with `INSERT IGNORE … SELECT` from the current three rows (a day in `cs_open_days` gets `<open>-<close>`, the others `closed`; if a legacy row is missing, the shipped `08:00`, `23:00`, `1,2,3,4,5`);
  2. converts each of the four texts to its `{schedule}` form only when it still equals the shipped text exactly (`UPDATE … WHERE config_key = … AND config_value = '<shipped text>'`); an edited text is left alone;
  3. prints what it did (expected: seven rows; the texts still in the old form count).
- `deploy/run-sql.sh`: file 15 joins the "safe to repeat" case and the final "should have printed" lines; its header comments list 11 to 15. `deploy/schema.sql`: the seven rows and the converted texts. `deploy/DEPLOYMENT.md`: the file 15 item and the deployment order. `deploy/DATABASE.md`: the seven rows, `{schedule}`, which rows are read. `deploy/.env.example`: `CHAT_ADMIN_API_KEY=` with a comment.
- Docs: `docs/integration-guide-crm.md` (reading and saving the hours, the key, errors, example JSON; settings table), `docs/integration-guide-auto-reply.md` (the placeholder), `docs/live-chat-update-crm.md`.

### Tests

- Unit (`npm test`): day value parsing and week validation; `isCsOpen` per weekday around the edges including a closed day and a shorter Saturday, and the fallback week built from the old rows; `{schedule}` rendering for the required outputs in all four languages and the grouping rules; the admin-key middleware (unset 403, wrong 401, right passes); PUT validation cases and GET shape through handlers (harness style of `test/presence/rest.test.ts`).
- Database (`npm run test:db`): reading with no rows (fallback), with all seven, with six (unreadable), with a bad value; saving writes seven rows and a failure leaves none changed; the reply is sent on a closed weekday and not inside a shorter Saturday window, and carries the rendered schedule; file 15 seeds from the old rows, converts only unedited shipped texts, and is a no-op the second time. Existing off-hours tests that build `CsHours` move to the week shape.

### Release: 1.1.5

- Picked by the user: this ships as **1.1.5**, a new release. Work goes on a new branch `release/1.1.5` cut from `release/1.1.4`; PR #27 (1.1.4) is not changed. Reason: the tag then tells which build has the CRM save and `{schedule}`, so SQL 15 can be tied to "image 1.1.5 or later".
- The version bump is its own commit, the same set of files as `aeeb2b2` (the 1.1.4 bump): `deploy/.env.example` (`APP_IMAGE`), `deploy/docker-compose.yml` (default tag), `deploy/install.sh`, `deploy/DEPLOYMENT.md` (tag and tar names), and the "Backend: image `maxco-chat-cs:1.1.x`" lines of the guides in `docs/`. The guides say file 15 and the CRM save need image 1.1.5.
- Building the 1.1.5 tars and the preprod source zip is a release step done after the work is merged, only when the user asks; it is not part of this build.

## What is left to the builder

File and function names (suggested: `src/utils/csSchedule.ts` for the week type, parsing and open/closed, `src/utils/scheduleText.ts` for rendering, `src/services/csHoursService.ts` for read and save, `requireAdminKey` next to `requireApiKey`); whether `parseCsHours` stays as the reader of the old rows; exact `400` messages; punctuation of Chinese lists beyond the examples; the SQL for the seed (`FIND_IN_SET` or an equivalent); keeping tests fast (no real clock).

## Calls made (not discussed)

- Closed weekday token `closed`; closed days are not named in the reply text (the days listed are the open ones).
- `PUT` replaces all seven days; no partial update.
- An all-closed week is rejected.
- Admin key unset → `403` (saving off), wrong key → `401`.
- `csHours: null` in `GET` when unreadable.
- Once the seven rows exist the old three are ignored but not deleted.
- Seed by `INSERT IGNORE`, so a re-run never reverts a CRM change.
- No `updatedBy` or audit log.
- Version is 1.1.5 (the user's choice); the bump commit is separate from the feature commits.
- Upgrade sequence: load the image and set `APP_IMAGE`, stop the app, run `run-sql.sh` (which includes 15), then `docker compose up -d`. `DEPLOYMENT.md` §5 (`start app` becomes `up -d`) and §10 are reworded to match.
- Rolling back after file 15 is not supported by a reverse SQL file or by also writing the old three rows: an older image ignores hours saved from the CRM and would send `{schedule}` in the reply. One sentence in `DEPLOYMENT.md` §10 says so.
