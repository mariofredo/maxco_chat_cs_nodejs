# Customer Support hours set from the CRM, per day — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The CRM can read and save Customer Support hours per weekday (each day its own window, or closed); the off-hours reply states the current schedule by itself; ships as 1.1.5.

**Architecture:** A pure schedule model (`CsSchedule`, seven days) read from seven `list_chat_config` rows with a fallback to the old three; a pure `{schedule}` renderer per language; a small service that reads and saves the week; one guarded `PUT` route plus an extended `GET`; SQL file 15 seeds the rows and converts only the shipped reply texts.

**Tech Stack:** TypeScript (ESM, `tsx`), Express 5, mysql2, `node:test`. Unit tests `npm test`; DB tests via `node --import tsx --env-file=.env.local --test --test-concurrency=1 <files>` (real local MySQL; tests restore what they change). `node_modules` is installed.

**Spec:** `docs/superpowers/specs/2026-12-11-cs-hours-crm-settings-design.md`

## Global Constraints

- Settings stay in `list_chat_config`; values fit `VARCHAR(255)`; MySQL 8.0, also MariaDB 10.4+.
- Day rows: keys `cs_hours_1` … `cs_hours_7` (1 = Monday, ISO); value `HH:MM-HH:MM` or `closed` (trimmed, `closed` case-insensitive); times WIB (fixed UTC+7), same day, close after open; at least one open day. Description: `Customer Support hours on <weekday>, WIB: HH:MM-HH:MM, or closed`.
- No `cs_hours_*` row → fall back to `cs_open_time` / `cs_close_time` / `cs_open_days`. Any row → all seven must exist and be valid, else the schedule is unreadable: log a warning, no automatic reply, `GET` returns `csHours: null`. Once the seven rows exist the old three are ignored, not deleted.
- API: `GET /api/chats/crm/config` → `data: { maxWaitingMinutes, csHours }`; `PUT /api/chats/crm/cs-hours` body `{ "csHours": [seven {day, open, close}] }`, `open`/`close` both `null` for a closed day; replaces the week in one transaction; `200 { success: true, data: { csHours } }`, `400 { success: false, message }` and nothing written when invalid. `PUT` needs `X-Admin-Key` = env `CHAT_ADMIN_API_KEY` (constant-time compare): env unset or blank → `403`, missing or wrong → `401`; the shared `X-API-Key` check still runs first.
- `{schedule}` is replaced by the server in the four reply texts; a text without it is sent unchanged. Language of the schedule is the text's language (`id_ID`, `en_US`, `zh_CN`, `zh_HK`); the default text (English empty) counts as `id_ID`. A database at the shipped values must send byte-identical replies to today's.
- SQL file 15 is idempotent and never overwrites a value a person set (CRM or SQL); it converts a text only when it still equals the shipped text exactly.
- Client docs (`deploy/*.md`, `docs/*.md`): present behavior only, no change history, no known issues.
- Upgrade sequence in the docs: load the image and set `APP_IMAGE`, stop the app, run `run-sql.sh`, then `docker compose up -d` (not `start`).
- Git: work on `release/1.1.5` (cut from `release/1.1.4`), commit as the steps say, the version bump is its own commit. Do not push; the user does.

## Review Focus

- A `PUT` carrying only the shared `X-API-Key` (no admin key) must be refused and write nothing — pinned at HTTP level in Task 4.
- Garbled stored values (six rows, `8:00-23:00`, `23:00-08:00`, empty string, all days closed) must make the schedule unreadable — no crash, no reply, `csHours: null` — Tasks 1, 3, 4.
- A shorter Saturday: `12:59` open, `13:00` closed; a closed weekday gets the reply all day — Task 3.
- Two saves at once never leave a half-written week — Task 3.
- Re-running file 15 after the CRM changed a day does not revert it, and after a client edited a text does not convert it — Task 5.

---

### Task 1: Schedule model, parsing and open/closed

**Files:**
- Create: `src/utils/csSchedule.ts`
- Test: `test/cs-hours/schedule.test.ts`
- Docs: commit the spec and this plan first.

**Interfaces:**
- Consumes: `parseCsHours(raw: { open?: unknown; close?: unknown; days?: unknown }): CsHours | null` from `src/utils/offHours.ts` (unchanged, reads the old three rows).
- Produces (all exported from `src/utils/csSchedule.ts`):
  - `type DayHours = { openMinutes: number; closeMinutes: number } | null` (`null` = closed); `type CsSchedule = DayHours[]` (length 7, index 0 = Monday).
  - `const CS_HOURS_KEYS: string[]` (`cs_hours_1` … `cs_hours_7`); `const LEGACY_HOURS_KEYS = ["cs_open_time", "cs_close_time", "cs_open_days"]`; `csHoursKey(isoDay: number): string`.
  - `parseDayValue(raw: unknown): DayHours | undefined` (`undefined` = invalid; `""` is invalid, not closed); `formatDayValue(day: DayHours): string`.
  - `scheduleFromRows(config: Record<string, string>): CsSchedule | null` (the reading rules in Global Constraints).
  - `isCsOpen(schedule: CsSchedule, at: Date): boolean` (WIB weekday and minutes, `open <= minutes < close`).
  - `type ApiDay = { day: number; open: string | null; close: string | null }`; `scheduleToApi(schedule: CsSchedule): ApiDay[]` (Monday first, zero-padded `HH:MM`); `scheduleFromApi(csHours: unknown): { ok: true; schedule: CsSchedule } | { ok: false; message: string }` (exactly seven entries, one per `day` 1..7 in any order, `open`/`close` both `null` or both valid `HH:MM` 00:00–23:59 with open before close, at least one open day; the message names the offending day).

- [ ] **Step 1: Branch and commit the design**

Run: `git switch -c release/1.1.5` then `git add docs/superpowers/specs/2026-12-11-cs-hours-crm-settings-design.md docs/superpowers/plans/2026-12-11-cs-hours-crm-settings.md && git commit -m "docs: spec and plan for CS hours set from the CRM"`. Expected: commit on `release/1.1.5`.

- [ ] **Step 2: Write the failing tests** in `test/cs-hours/schedule.test.ts` (instants written in WIB, `new Date("2026-12-07T08:00:00+07:00")`; 7 Dec 2026 is a Monday):
  - `parseDayValue`: `"08:00-23:00"` → `{ openMinutes: 480, closeMinutes: 1380 }`; `" Closed "` → `null`; `undefined` for `"23:00-08:00"`, `"08:00-08:00"`, `"8:00-23:00"`, `"24:00-25:00"`, `""`, `5`, `null`.
  - `formatDayValue` round-trips both forms.
  - `scheduleFromRows`: seven valid rows → the exact week; no `cs_hours_*` rows with `{cs_open_time:"08:00", cs_close_time:"23:00", cs_open_days:"1,2,3,4,5"}` → Mon–Fri `480/1380`, Sat and Sun `null`; no rows and no legacy keys → `null`; six rows → `null`; one bad value → `null`; seven `closed` → `null`; rows present win over legacy.
  - `isCsOpen` with a week of Mon–Fri `08:00-23:00`, Sat `09:00-13:00`, Sun closed: Mon 07:59 false, 08:00 true, 22:59 true, 23:00 false; Sat 08:59 false, 09:00 true, 12:59 true, 13:00 false; Sun 12:00 false; same answers with `process.env.TZ` set to `UTC`, `America/New_York`, `Asia/Jakarta` (restore it after).
  - `scheduleToApi` of that week gives seven `{day, open, close}` with `null`/`null` on Sunday; `scheduleFromApi(scheduleToApi(week))` returns `{ ok: true, schedule: week }`; `ok: false` for: not an array, six entries, a duplicate `day`, `day: 8`, `open` equal to `close`, `open: "10:00", close: null`, `"24:00"`, seven closed days; each message contains the day number where a day is at fault.

- [ ] **Step 3: Run to see them fail**

Run: `node --import tsx --test test/cs-hours/schedule.test.ts`. Expected: FAIL, module `csSchedule.js` not found.

- [ ] **Step 4: Implement `src/utils/csSchedule.ts`** with the signatures above. Reuse the WIB shift approach of `isCsOpen` in `offHours.ts` (shift by 7 h, read the UTC fields). The legacy path turns `parseCsHours` output into a week.

- [ ] **Step 5: Run to see them pass**

Run: `node --import tsx --test test/cs-hours/schedule.test.ts` then `npm test` and `npx tsc --noEmit`. Expected: all pass, no tsc output.

- [ ] **Step 6: Commit** — `git add src/utils/csSchedule.ts test/cs-hours/schedule.test.ts && git commit -m "feat(cs-hours): weekly schedule model, parsing and open/closed check"`.

---

### Task 2: `{schedule}` rendering

**Files:**
- Create: `src/utils/scheduleText.ts`
- Test: `test/cs-hours/schedule-text.test.ts`

**Interfaces:**
- Consumes: `CsSchedule` from `src/utils/csSchedule.ts`; `ReplyLanguage` from `src/utils/replyLanguage.ts`.
- Produces: `renderSchedule(schedule: CsSchedule, language: ReplyLanguage): string`; `fillSchedule(text: string, schedule: CsSchedule, language: ReplyLanguage): string` (replaces every `{schedule}`; returns the text untouched when it has none).

- [ ] **Step 1: Write the failing tests** with the exact strings (build weeks with a small helper from `"HH:MM-HH:MM" | "closed"` values through `parseDayValue`):
  - Mon–Fri `08:00-23:00`, Sat/Sun closed → `id_ID` `08.00–23.00 WIB (Senin–Jumat)`; `en_US` `08.00–23.00 WIB (Monday–Friday)`; `zh_CN` `08.00–23.00 WIB（周一至周五）`; `zh_HK` `08.00–23.00 WIB（星期一至星期五）`.
  - Byte-identical to today's: for each language, `fillSchedule(<DEFAULT_OFF_HOURS_MESSAGES[l] with its fixed fragment (the exact strings above) replaced by "{schedule}">, defaultWeek, l)` equals `DEFAULT_OFF_HOURS_MESSAGES[l]` (import from `src/utils/offHours.ts`).
  - Mon–Fri `08:00-23:00` + Sat `09:00-13:00` → `Senin–Jumat 08.00–23.00 WIB, Sabtu 09.00–13.00 WIB`; `Monday–Friday 08.00–23.00 WIB, Saturday 09.00–13.00 WIB`; `zh_CN` `周一至周五 08.00–23.00 WIB，周六 09.00–13.00 WIB`.
  - Mon, Wed, Fri alike → `08.00–23.00 WIB (Senin, Rabu, Jumat)`; zh_CN `08.00–23.00 WIB（周一、周三、周五）`.
  - Days 1,2,3,5 alike → `08.00–23.00 WIB (Senin–Rabu, Jumat)`; days 1,2 alike → `(Senin, Selasa)`; all seven alike → `08.00–23.00 WIB (setiap hari)`, `(every day)`, `（每天）`.
  - Non-adjacent days with the same window share a group even when another window sits between them (Mon `08:00-17:00`, Tue `09:00-12:00`, Wed `08:00-17:00` → `Senin, Rabu 08.00–17.00 WIB, Selasa 09.00–12.00 WIB`).
  - `fillSchedule`: a text with `{schedule}` twice gets both replaced; a text without the placeholder is returned unchanged.

- [ ] **Step 2: Run to see them fail**

Run: `node --import tsx --test test/cs-hours/schedule-text.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement** both functions. Rules (spec, "`{schedule}` in the reply"): group open days by identical window, groups ordered by first weekday; inside a group three or more consecutive weekdays become a range (`–`, Chinese `至`), others are listed (`, `, Chinese `、`), a group of all seven is `setiap hari` / `every day` / `每天`; closed days are never named; one group → `<hours> (<days>)` (Chinese full-width `（…）`), several → `<days> <hours>` joined with `, ` (Chinese `，`); hours are `HH.MM–HH.MM WIB`. Day names: id `Senin Selasa Rabu Kamis Jumat Sabtu Minggu`; en `Monday` … `Sunday`; zh_CN `周一` … `周日`; zh_HK `星期一` … `星期日`.

- [ ] **Step 4: Run to see them pass**

Run: `node --import tsx --test test/cs-hours/schedule-text.test.ts`, then `npm test`, `npx tsc --noEmit`. Expected: pass.

- [ ] **Step 5: Commit** — `git add src/utils/scheduleText.ts test/cs-hours/schedule-text.test.ts && git commit -m "feat(cs-hours): render the schedule into the reply text in four languages"`.

---

### Task 3: Read and save service; the reply follows the schedule

**Files:**
- Create: `src/services/csHoursService.ts`
- Modify: `src/services/offHoursService.ts` (`OffHoursSettings`, `readOffHoursSettings`, `sendOffHoursReply`); `src/utils/offHours.ts` (remove `isCsOpen`, keep `CsHours` and `parseCsHours`)
- Modify tests: `test/off-hours/utils.test.ts` (drop the `isCsOpen` tests, now covered in Task 1), `test-db/off-hours-reply.test.ts`, `test-db/reply-language.test.ts`, `test-db/off-hours-wiring.test.ts` only if it breaks
- Create tests: `test-db/cs-hours-service.test.ts`; add helper `snapshotConfig` to `test-db/helpers.ts`

**Interfaces:**
- Consumes: Task 1 (`CsSchedule`, `CS_HOURS_KEYS`, `LEGACY_HOURS_KEYS`, `csHoursKey`, `scheduleFromRows`, `formatDayValue`, `isCsOpen`), Task 2 (`fillSchedule`), `pool` from `src/config/db.ts`.
- Produces:
  - `readCsSchedule(): Promise<CsSchedule | null>` and `saveCsSchedule(schedule: CsSchedule): Promise<void>` in `src/services/csHoursService.ts`. Read: one query for the seven plus the three legacy keys, `scheduleFromRows`; unreadable or a database error → `console.warn` and `null`. Save: one transaction on one connection, seven `INSERT … ON DUPLICATE KEY UPDATE config_value`, rows in key order 1..7, rollback and rethrow on any error.
  - `OffHoursSettings = { schedule: CsSchedule; messages: ReplyTexts }` (was `hours`).
  - `snapshotConfig(keys: string[]): Promise<() => Promise<void>>` in `test-db/helpers.ts`: records the current rows (value and description) of those keys; the returned function puts them back (re-inserts rows that existed, deletes rows that did not).

- [ ] **Step 1: Write the failing tests.**
  - `test-db/cs-hours-service.test.ts` (restore with `snapshotConfig` over the seven keys and the three legacy keys, in `before`/`after`): `readCsSchedule` with the seven rows deleted and legacy rows Mon–Fri `08:00`/`23:00` returns that week; with all seven rows set returns them; with six rows returns `null` and warns once; with one value `"8:00-23:00"` returns `null`; `saveCsSchedule(week)` then `readCsSchedule()` returns `week` and the stored values are `08:00-23:00` … `closed`; a second save replaces; **atomic**: wrap `pool.getConnection` (via `t.mock.method`) so the fourth `INSERT` throws, assert `saveCsSchedule` rejects and all seven rows are as before; **concurrent**: `Promise.all` of two saves of different weeks leaves the rows equal to exactly one of the two weeks.
  - `test-db/off-hours-reply.test.ts`: move `closedNow()` and the "no reply while CS is open" test to schedules (a week built with `scheduleFromRows` or `parseDayValue`); add, using `sendOffHoursReply(trigger, { now, settings })` with week Mon–Fri `08:00-23:00`, Sat `09:00-13:00`, Sun closed and a message `"Layanan {schedule}"` for `id_ID` (`chat_data.user_country_code: "id_ID"`): Saturday 12:59 WIB → `false`; Saturday 13:00 → `true` and the stored message is `Layanan Senin–Jumat 08.00–23.00 WIB, Sabtu 09.00–13.00 WIB`; Sunday 12:00 → `true`; a message without `{schedule}` is stored unchanged; a `default`-only text (no language match) renders in `id_ID`. `readOffHoursSettings` tests expect `settings?.schedule` to equal the Mon–Fri week and, where they set the legacy rows, first delete the seven rows (restored afterwards).
  - `test-db/reply-language.test.ts`: its `closedNow` builds `{ schedule, messages }`.

- [ ] **Step 2: Run to see them fail**

Run: `node --import tsx --env-file=.env.local --test --test-concurrency=1 test-db/cs-hours-service.test.ts test-db/off-hours-reply.test.ts test-db/reply-language.test.ts`. Expected: FAIL (missing service, `schedule` undefined). If everything is skipped for `MYSQLDATABASE`, stop and tell the user.

- [ ] **Step 3: Implement** `csHoursService.ts` and `snapshotConfig`. In `offHoursService.ts`: `CONFIG_KEYS` also lists `CS_HOURS_KEYS` and `LEGACY_HOURS_KEYS`; `readOffHoursSettings` builds the schedule with `scheduleFromRows(config)` (unreadable → the existing warn-and-`null` path, warning text names `cs_hours_1…7` and the old three); `sendOffHoursReply` uses `isCsOpen(settings.schedule, now)` and fills the picked text with `fillSchedule(text, settings.schedule, language ?? "id_ID")` where `language` comes from `pickReplyText`. Remove `isCsOpen` from `offHours.ts` and its tests from `test/off-hours/utils.test.ts`.

- [ ] **Step 4: Run to see them pass**

Run: the Step 2 command plus `test-db/off-hours-wiring.test.ts`, then `npm test` and `npx tsc --noEmit`. Expected: all pass.

- [ ] **Step 5: Commit** — `git add src test test-db && git commit -m "feat(cs-hours): read and save the weekly schedule; the off-hours reply follows it"`.

---

### Task 4: Admin key, endpoints, CRM guide

**Files:**
- Modify: `src/middleware/apiKey.ts` (add `requireAdminKey`), `src/routes/chatRoutes.ts`, `src/controllers/crmChatController.ts` (`getCrmChatConfig`, new `saveCrmCsHours`)
- Test: `test/middleware/admin-key.test.ts`, `test-db/crm-cs-hours.test.ts`
- Modify docs: `deploy/.env.example` (`CHAT_ADMIN_API_KEY=` with a comment, next to `CHAT_API_KEY`), `deploy/DEPLOYMENT.md` §6 (env var row), `docs/integration-guide-crm.md` (new subsection "CS hours from the CRM": line "Backend: image `maxco-chat-cs:1.1.5`, with SQL file 15 (`15_dbchanges_202612111000.sql`)", read, save, the key header, the status codes, one example JSON)

**Interfaces:**
- Consumes: Task 1 (`scheduleToApi`, `scheduleFromApi`), Task 3 (`readCsSchedule`, `saveCsSchedule`).
- Produces: `requireAdminKey(req: Request, res: Response, next: NextFunction): void` exported from `src/middleware/apiKey.ts` (reuse its `timingSafeEqual`; header `x-admin-key`; `403 { error: "Forbidden", message }` when `CHAT_ADMIN_API_KEY` is unset or blank, `401 { error: "Unauthorized", message }` when missing or wrong); `saveCrmCsHours(req: Request, res: Response): Promise<void>`; route `crmRoutes.put("/cs-hours", requireAdminKey, CrmChat.saveCrmCsHours)`.

- [ ] **Step 1: Write the failing tests.**
  - `test/middleware/admin-key.test.ts` (handler harness like `test/presence/rest.test.ts`, set and restore `process.env.CHAT_ADMIN_API_KEY`): unset and `"  "` → status 403, `next` not called; set, header missing → 401; wrong (same length and different length) → 401; right → `next` called once.
  - `test-db/crm-cs-hours.test.ts` (snapshot and restore the seven and three keys): mount `chatRoutes` the way `src/app.ts` does (`express.json()`, `app.use("/api/chats", requireApiKey, chatRoutes)`) on `http.createServer(app).listen(0)` and call it with `fetch`. With `CHAT_API_KEY` unset in the test process and `CHAT_ADMIN_API_KEY=secret`: `GET /api/chats/crm/config` returns `data.csHours` as seven `{day, open, close}` and still `maxWaitingMinutes`; `PUT` without `X-Admin-Key` → 401 and rows unchanged; with `CHAT_ADMIN_API_KEY` unset → 403 and rows unchanged; with the right key and a valid week (Mon–Fri `08:00`–`23:00`, Sat `09:00`–`13:00`, Sun closed) → 200, body `data.csHours` equals the sent week, rows are `08:00-23:00` … `closed`, and a following `GET` returns it; invalid bodies → 400 with a `message` and rows unchanged: no `csHours`, six entries, duplicate day, `open` equal `close`, one-sided `null`, all days closed, `"24:00"`; `GET` with six rows stored → `csHours: null`.

- [ ] **Step 2: Run to see them fail**

Run: `node --import tsx --test test/middleware/admin-key.test.ts` and `node --import tsx --env-file=.env.local --test --test-concurrency=1 test-db/crm-cs-hours.test.ts`. Expected: FAIL (no `requireAdminKey`, route missing).

- [ ] **Step 3: Implement** the middleware, the controller changes (`getCrmChatConfig` adds `csHours: schedule ? scheduleToApi(schedule) : null`; `saveCrmCsHours` takes `req.body?.csHours` through `scheduleFromApi`, `400 { success: false, message }` when invalid, then `saveCsSchedule`, then `200 { success: true, data: { csHours: scheduleToApi(schedule) } }`; errors `500` like the neighbours), the route, and the docs listed above.

- [ ] **Step 4: Run to see them pass**

Run: both commands from Step 2, then `npm test`, `npx tsc --noEmit`. Expected: pass.

- [ ] **Step 5: Commit** — `git add src test test-db deploy docs && git commit -m "feat(cs-hours): CRM reads and saves the weekly hours, saving needs an admin key"`.

---

### Task 5: SQL file 15, deployment files, reply-text docs

**Files:**
- Create: `deploy/sql/15_dbchanges_202612111000.sql`, `sql/dbchanges_202612111000.sql` (same change for existing handovers, header says it applies to databases that already ran 01–14)
- Modify: `deploy/run-sql.sh`, `deploy/schema.sql`, `deploy/DEPLOYMENT.md`, `deploy/DATABASE.md`, `docs/integration-guide-crm.md` (settings table), `docs/integration-guide-auto-reply.md`, `docs/live-chat-update-crm.md`
- Test: `test-db/migration-15.test.ts`

**Interfaces:**
- Consumes: Task 2 (`fillSchedule`), Task 1 (`CS_HOURS_KEYS`, `parseDayValue`), `DEFAULT_OFF_HOURS_MESSAGES` and `OFF_HOURS_MESSAGE_KEYS` from `src/utils/offHours.ts`; `snapshotConfig` (Task 3); `runSqlFile` (`test-db/helpers.ts`).
- Produces: file 15 whose last `SELECT` returns `cs_hours_rows` and `schedule_texts` (expected `7` and `4` on a database at the shipped values); converted texts `<shipped text with its fixed hours fragment replaced by {schedule}>` (e.g. id: `… Layanan kami tersedia {schedule}. Saat ini di luar jam operasional — …`).

- [ ] **Step 1: Write the failing test** `test-db/migration-15.test.ts`, looping over both files (`deploy/sql/15_…` and the handover copy), restoring with `snapshotConfig` over the seven keys, the three legacy keys and the four text keys:
  - legacy `08:00`/`23:00`/`1,2,3,4,5`, seven rows deleted, texts at the shipped values → after the file: rows `08:00-23:00` ×5 then `closed` ×2; the closing `SELECT` is `7` and `4`; for each language `fillSchedule(<stored text>, week from the rows, language)` equals `DEFAULT_OFF_HOURS_MESSAGES[language]`.
  - legacy `09:00`/`17:30`/`1,3` → Monday and Wednesday `09:00-17:30`, the others `closed`.
  - a row the CRM changed (`cs_hours_2 = 10:00-12:00`) survives a second run; the second run changes no row and no text.
  - a text edited by hand (`off_hours_reply_message_en_us = 'My own text 08.00–23.00'`) is left alone and the closing `schedule_texts` is `3`.
  - legacy rows missing → rows seeded with `08:00-23:00` Mon–Fri.

- [ ] **Step 2: Run to see it fail**

Run: `node --import tsx --env-file=.env.local --test --test-concurrency=1 test-db/migration-15.test.ts`. Expected: FAIL (file missing).

- [ ] **Step 3: Write file 15 and its copy** in the style of file 14 (header comment, the `USE \`maxco_chat_im\`;` line and `SET NAMES utf8mb4;` as the siblings have them, idempotent, closing `SELECT`): (1) `INSERT IGNORE … SELECT` of the seven rows from the three legacy rows (a day found in `cs_open_days` — spaces removed, `FIND_IN_SET` — gets `<open>-<close>`, the others `closed`; shipped `08:00`, `23:00`, `1,2,3,4,5` when a legacy row is missing; descriptions as in Global Constraints); (2) four `UPDATE … SET config_value = '<converted>' WHERE config_key = '<key>' AND config_value = '<shipped text>'`, copying the shipped texts byte for byte from file 13 and 14; (3) the closing `SELECT` named above. Then: `run-sql.sh` (file 15 joins the `11_*|12_*|13_*|14_*` case, the header comments list 11–15, the closing lines add `File 15 should have printed: 7  4`); `schema.sql` (the seven rows in key order after `cs_close_time`, the four texts in converted form); `DEPLOYMENT.md` (item for file 15 and `03..15` / idempotent-file lists wherever 14 is named, the upgrade block ends `docker compose up -d` instead of `start app` with a line that the new `APP_IMAGE` must be set first, one sentence in §10 Rollback that an image older than 1.1.5 ignores hours saved from the CRM and would send `{schedule}`); `DATABASE.md` (the seven rows, `{schedule}`, which rows are read, closed days); the CRM guide settings table (the seven rows replace the three, message row mentions `{schedule}`, closed days); `integration-guide-auto-reply.md` and `live-chat-update-crm.md` (the placeholder and that a text without it keeps its fixed hours); all with "Backend: image `maxco-chat-cs:1.1.5`" where a new feature is named.

- [ ] **Step 4: Run to see it pass**

Run: `node --import tsx --env-file=.env.local --test --test-concurrency=1 test-db/migration-15.test.ts test-db/migration-13.test.ts test-db/migration-14.test.ts`, then `bash -n deploy/run-sql.sh`. Expected: pass, no output from `bash -n`. Then `git grep -n "03\.\.14\|and 14\b" -- deploy docs ':!docs/superpowers'` and fix any list that should now say 15.

- [ ] **Step 5: Commit** — `git add deploy sql docs test-db && git commit -m "feat(sql): file 15 seeds the per-day hours and moves the reply texts to {schedule}"`.

---

### Task 6: Version 1.1.5 (separate commit)

**Files:**
- Modify: `deploy/.env.example` (`APP_IMAGE`), `deploy/docker-compose.yml` (default tag), `deploy/install.sh` (`APP_IMAGE_TAG` default), `deploy/DEPLOYMENT.md` (every current tag and tar name)

**Interfaces:**
- Consumes: the same file set and style as commit `aeeb2b2` (the 1.1.4 bump). The guides keep their `1.1.4` lines for the features 1.1.4 introduced; the new sections of Tasks 4 and 5 already say `1.1.5`.
- Produces: default image `maxco-chat-cs:1.1.5`, tar names `maxco-chat-cs_1.1.5_linux-{amd64,arm64}.tar`.

- [ ] **Step 1: Bump** every `1.1.4` in the four files to `1.1.5`.

- [ ] **Step 2: Verify**

Run: `git grep -n "1\.1\.4" -- deploy ':!deploy/*.tar*'`. Expected: no output. Run `bash -n deploy/install.sh` (no output) and `npm test` (pass).

- [ ] **Step 3: Commit** — `git add deploy && git commit -m "release: 1.1.5 (image tag, .env.example, install.sh, compose default, docs)"`.

---

## Not in this plan

Pushing the branch or opening a PR (the user decides the base: `release/1.1.4` or `main`), building the 1.1.5 tars and the preprod zip, the CRM screen, the CRM list preview follow-up, the stale line in `docs/panduan-menjalankan-dan-menguji.md`.
