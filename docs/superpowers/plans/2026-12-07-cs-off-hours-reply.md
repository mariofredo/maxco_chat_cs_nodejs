# Automatic reply outside CS hours Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a customer writes in a Customer Support chat while CS is closed, the server stores and sends a fixed automatic message, once per closed period per chat.

**Architecture:** Pure time helpers (`src/utils/offHours.ts`) decide open/closed and the start of the current closed period in WIB. A service (`src/services/offHoursService.ts`) reads the settings from `list_chat_config`, stores the `system` message under a row lock and emits it like the auto-close notice. `send_message` calls the service fire-and-forget after the customer's message is delivered.

**Tech Stack:** Node 24, TypeScript, Express 5, Socket.IO 4, mysql2 (pool `timezone: "Z"`, session UTC), `node:test` + `tsx`.

**Spec:** `docs/superpowers/specs/2026-12-07-cs-off-hours-reply-design.md`

## Global Constraints

- Only `sender_type 'user'` messages in chats with `category_id = 1`.
- CS hours are WIB = fixed UTC+7 (no daylight saving); never use the process time zone.
- Defaults: open `08:00`, close `23:00`, days `1,2,3,4,5` (ISO, Monday = 1); holidays are ignored.
- Text, word for word: `Halo, terima kasih telah menghubungi Customer Support Maxco Futures. Layanan kami tersedia 08.00–23.00 WIB (Senin–Jumat). Saat ini di luar jam operasional — pesan Anda akan dibalas pada jam kerja berikutnya.` (207 characters; `–` en dash, `—` em dash).
- Stored message: `sender_type 'system'`, `sender_id 'system'`, `sender_name 'Maxco Customer Support'` (reuse `SYSTEM_SENDER_ID` / `SYSTEM_SENDER_NAME` from `src/utils/autoClose.ts`), `content_type 1`, `metadata {"type":"off_hours"}`, `created_at NOW()`.
- Once per closed period per chat; a closed period runs from an operating day's close time to the next operating day's open time.
- Setting keys: `off_hours_reply_enabled`, `cs_open_time`, `cs_close_time`, `cs_open_days`, `off_hours_reply_message`. Ships with `off_hours_reply_enabled = 0`.
- Missing, invalid or unreadable settings → no reply, `console.warn`; never a crash, never a blank message.
- A failure in the off-hours path never fails or delays the customer's own message.

## Review Focus

- **Server not in WIB** (container `TZ` unset or UTC): the same instant gives the same open/closed answer and period start → Task 1, `results do not depend on the process time zone`.
- **Double send** (two customer messages at the same moment): exactly one reply → Task 3, `two calls at once store one reply`.
- **Badly edited settings** (`8:00`, `24:00`, close before open, empty days, blank text): no reply, no crash → Task 1 `parseCsHours rejects…`, Task 3 `blank message turns the feature off`.
- **Message moved to a new ticket** (customer writes into a closed ticket at night): the reply lands in the new ticket and reaches `user_<id>` → Task 3, `reply follows a message moved to a new ticket`.
- **Weekend after a Friday-night message**: Saturday belongs to Friday's period, so no second reply → Task 1 period case `Sat 10:00 → Fri 23:00`.

---

### Task 1: Time helpers

**Files:**
- Create: `src/utils/offHours.ts`
- Test: `test/off-hours/utils.test.ts`

**Interfaces:**
- Produces:
  - `export const OFF_HOURS_METADATA_TYPE = "off_hours"`
  - `export const DEFAULT_OFF_HOURS_MESSAGE: string` — the exact text from Global Constraints.
  - `export type CsHours = { openMinutes: number; closeMinutes: number; openDays: number[] }` — minutes after midnight WIB; ISO weekdays, sorted, unique.
  - `export function parseCsHours(raw: { open?: unknown; close?: unknown; days?: unknown }): CsHours | null`
  - `export function isOffHoursReplyEnabled(raw: unknown): boolean` — true only for `"1"` (trimmed).
  - `export function isCsOpen(hours: CsHours, at: Date): boolean`
  - `export function closedPeriodStart(hours: CsHours, at: Date): Date | null` — `null` while open.

- [ ] **Step 1: Write the failing tests** (`node:test`, `assert/strict`; build instants with an offset, e.g. `const wib = (s: string) => new Date(`${s}:00+07:00`)`; `DEFAULT = parseCsHours({ open: "08:00", close: "23:00", days: "1,2,3,4,5" })!`). 7 Dec 2026 is a Monday.

```ts
test("parseCsHours reads the shipped settings", () => {
  assert.deepEqual(parseCsHours({ open: "08:00", close: "23:00", days: "1,2,3,4,5" }),
    { openMinutes: 480, closeMinutes: 1380, openDays: [1, 2, 3, 4, 5] });
  assert.deepEqual(parseCsHours({ open: "08:00", close: "23:00", days: " 5, 1,1 " })?.openDays, [1, 5]);
});
test("parseCsHours rejects bad values", () => {
  for (const raw of [
    { open: "8", close: "23:00", days: "1" }, { open: "08:00", close: "24:00", days: "1" },
    { open: "23:00", close: "08:00", days: "1" }, { open: "08:00", close: "08:00", days: "1" },
    { open: "08:00", close: "23:00", days: "" }, { open: "08:00", close: "23:00", days: "0,8" },
    { open: "08:00", close: "23:00", days: "abc" }, {},
  ]) assert.equal(parseCsHours(raw), null, JSON.stringify(raw));
});
test("isOffHoursReplyEnabled is on only for 1", () => {
  assert.equal(isOffHoursReplyEnabled("1"), true);
  assert.equal(isOffHoursReplyEnabled(" 1 "), true);
  for (const raw of ["0", "", "true", undefined, null]) assert.equal(isOffHoursReplyEnabled(raw), false);
});
test("isCsOpen around the edges", () => {
  assert.equal(isCsOpen(DEFAULT, wib("2026-12-07T07:59")), false);
  assert.equal(isCsOpen(DEFAULT, wib("2026-12-07T08:00")), true);
  assert.equal(isCsOpen(DEFAULT, wib("2026-12-07T22:59")), true);
  assert.equal(isCsOpen(DEFAULT, wib("2026-12-07T23:00")), false);
  assert.equal(isCsOpen(DEFAULT, wib("2026-12-12T12:00")), false); // Saturday
  assert.equal(isCsOpen(DEFAULT, wib("2026-12-13T12:00")), false); // Sunday
});
test("closedPeriodStart gives the latest close time", () => {
  const cases: Array<[string, string | null]> = [
    ["2026-12-08T02:00", "2026-12-07T23:00"], // Tue night → Mon 23:00
    ["2026-12-12T10:00", "2026-12-11T23:00"], // Sat → Fri 23:00
    ["2026-12-14T07:59", "2026-12-11T23:00"], // Mon before opening → Fri 23:00
    ["2026-12-08T23:30", "2026-12-08T23:00"], // Tue after closing → Tue 23:00
    ["2026-12-07T12:00", null],               // open
  ];
  for (const [at, start] of cases)
    assert.deepEqual(closedPeriodStart(DEFAULT, wib(at)), start === null ? null : wib(start), at);
});
test("results do not depend on the process time zone", () => {
  const saved = process.env.TZ;
  try {
    for (const tz of ["UTC", "America/New_York", "Asia/Jakarta"]) {
      process.env.TZ = tz;
      assert.equal(isCsOpen(DEFAULT, wib("2026-12-07T07:59")), false, tz);
      assert.deepEqual(closedPeriodStart(DEFAULT, wib("2026-12-14T07:59")), wib("2026-12-11T23:00"), tz);
    }
  } finally { if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved; }
});
test("default message is the given text and fits the config column", () => {
  assert.equal(DEFAULT_OFF_HOURS_MESSAGE, "Halo, terima kasih telah menghubungi Customer Support Maxco Futures. Layanan kami tersedia 08.00–23.00 WIB (Senin–Jumat). Saat ini di luar jam operasional — pesan Anda akan dibalas pada jam kerja berikutnya.");
  assert.ok(DEFAULT_OFF_HOURS_MESSAGE.length <= 255);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test`
Expected: FAIL, `Cannot find module '../../src/utils/offHours.js'`.

- [ ] **Step 3: Implement `src/utils/offHours.ts`**

`HH:MM` = two digits each, 00–23 / 00–59; days = comma list of whole numbers 1–7, at least one; `open < close`. Work only with UTC getters on `at + 7 h` (`WIB_OFFSET_MS = 7 * 60 * 60 * 1000`); ISO weekday = `getUTCDay() || 7`. `closedPeriodStart`: return `null` if open; otherwise, for `d = 0..7`, take the WIB date of `at` minus `d` days; if its weekday is in `openDays`, its close instant is that WIB midnight + `closeMinutes` − 7 h; return the first one `<= at`.

- [ ] **Step 4: Run to verify it passes**

Run: `npm test`
Expected: PASS, all suites green.

- [ ] **Step 5: Commit**

```bash
git add src/utils/offHours.ts test/off-hours/utils.test.ts
git commit -m "feat(off-hours): CS hours and closed-period helpers in WIB"
```

---

### Task 2: Settings in the database (SQL, run-sql.sh, schema, DB docs)

**Files:**
- Create: `deploy/sql/13_dbchanges_202612071000.sql`, `sql/dbchanges_202612071000.sql`
- Modify: `deploy/schema.sql` (next to the `auto_close_*` rows, ~line 167), `deploy/run-sql.sh` (the `11_*|12_*)` case), `deploy/DATABASE.md` (config table after `auto_close_message`; `sender_type` row ~line 101), `deploy/DEPLOYMENT.md` §5 (lines ~125, ~158, ~175, and a bullet for file 13 after the file 12 bullet)
- Test: `test-db/migration-13.test.ts`

**Interfaces:**
- Consumes: `DEFAULT_OFF_HOURS_MESSAGE` (Task 1) in the test.
- Produces: the five `list_chat_config` rows read by Task 3.

- [ ] **Step 1: Write the failing test** (`describe(..., { skip: !hasDb && "MYSQLDATABASE not set" })`, `runSqlFile` from `test-db/helpers.ts`; save the current `off_hours_reply_enabled` value in `before` and restore it in `after`)

```ts
test("file 13 adds the five settings", async () => {
  const last = await runSqlFile("deploy/sql/13_dbchanges_202612071000.sql");
  assert.equal(Number(last?.off_hours_settings), 5);
  const map = await readConfig(); // SELECT config_key, config_value ... IN (the five keys)
  assert.equal(map.cs_open_time, "08:00");
  assert.equal(map.cs_close_time, "23:00");
  assert.equal(map.cs_open_days, "1,2,3,4,5");
  assert.equal(map.off_hours_reply_message, DEFAULT_OFF_HOURS_MESSAGE); // catches a lost UTF-8 dash
});
test("running file 13 again keeps a value someone changed", async () => {
  await pool.query("UPDATE list_chat_config SET config_value = '1' WHERE config_key = 'off_hours_reply_enabled'");
  await runSqlFile("deploy/sql/13_dbchanges_202612071000.sql");
  assert.equal((await readConfig()).off_hours_reply_enabled, "1");
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --import tsx --env-file=.env.local --test test-db/migration-13.test.ts`
Expected: FAIL, file not found (`ENOENT`).

- [ ] **Step 3: Write `deploy/sql/13_dbchanges_202612071000.sql`**

Header in the style of file 12 (what it does, applies to databases that ran 01..12, new deployments get it from `docker-entrypoint-initdb.d`, **idempotent: safe to run more than once, never overwrites a value already set**, how to switch on). Then `USE \`maxco_chat_im\`;`, `SET NAMES utf8mb4;`, one `INSERT IGNORE INTO list_chat_config (config_key, config_value, description) VALUES` with:

| key | value | description |
|---|---|---|
| `off_hours_reply_enabled` | `0` | `Automatic reply to a customer who writes to Customer Support outside CS hours: 1 = on, anything else = off` |
| `cs_open_time` | `08:00` | `Customer Support opens, WIB, HH:MM` |
| `cs_close_time` | `23:00` | `Customer Support closes, WIB, HH:MM` |
| `cs_open_days` | `1,2,3,4,5` | `Days Customer Support is open, ISO weekdays: 1 = Monday ... 7 = Sunday` |
| `off_hours_reply_message` | the exact text | `Automatic reply, once per closed period, in a Customer Support chat. It states the hours: change it when the hours change` |

End with `SELECT COUNT(*) AS off_hours_settings FROM list_chat_config WHERE config_key IN (…the five…);`. `sql/dbchanges_202612071000.sql` is the same SQL with the handover header (as `sql/dbchanges_202611241200.sql` is to file 12).

- [ ] **Step 4: Update the rest**

- `deploy/schema.sql`: the five rows as plain `INSERT INTO` lines, same values, next to the `auto_close_*` rows.
- `deploy/run-sql.sh`: `11_*|12_*|13_*)` in the "safe to repeat" case.
- `deploy/DATABASE.md`: one row per setting in the config table; the `system` description also names the off-hours reply (`metadata {"type":"off_hours"}`).
- `deploy/DEPLOYMENT.md` §5: add file 13 to the run-sql list (line ~125), the order comment (`03..13_dbchanges`), the idempotent list (line ~175), and a bullet: what it adds, ships off, switch on with `UPDATE list_chat_config SET config_value = '1' WHERE config_key = 'off_hours_reply_enabled';` only after the app and CRM render every `system` message; no restart needed.

- [ ] **Step 5: Run to verify it passes**

Run: `node --import tsx --env-file=.env.local --test test-db/migration-13.test.ts` then `npm test`
Expected: PASS (DB suite skipped only if no `.env.local`).

- [ ] **Step 6: Commit**

```bash
git add deploy/sql/13_dbchanges_202612071000.sql sql/dbchanges_202612071000.sql deploy/schema.sql deploy/run-sql.sh deploy/DATABASE.md deploy/DEPLOYMENT.md test-db/migration-13.test.ts
git commit -m "feat(sql): CS hours and off-hours reply settings, shipped off"
```

---

### Task 3: Off-hours reply service

**Files:**
- Create: `src/services/offHoursService.ts`
- Test: `test-db/off-hours-reply.test.ts`

**Interfaces:**
- Consumes: Task 1 helpers and constants; `SYSTEM_SENDER_ID`, `SYSTEM_SENDER_NAME` (`src/utils/autoClose.ts`); `getChatById` (`src/services/chatService.ts`); `sendChatPush` (`src/services/pushService.ts`); `CS_PUSH_TITLE` (`src/utils/pushTitle.ts`); `getIO` (`src/sockets/io.ts`); `pool`.
- Produces:
  - `export type OffHoursSettings = { hours: CsHours; message: string }`
  - `export async function readOffHoursSettings(): Promise<OffHoursSettings | null>` — one query for the five keys; `null` when off, invalid, blank text or unreadable (`console.warn`).
  - `export type OffHoursTrigger = { chat_id: number | string; sender_type: string; previous_chat_id: number | null; chat_data: { user_id: string; category_id?: number | string | null } | null }`
  - `export async function sendOffHoursReply(msg: OffHoursTrigger, opts?: { now?: Date; settings?: OffHoursSettings | null }): Promise<boolean>` — `opts.settings` absent → `readOffHoursSettings()`; `null` → off. True only when a reply was stored and sent.

- [ ] **Step 1: Write the failing tests** (pattern of `test-db/auto-close.test.ts`: `fakeIO` + `setIO`, `insertChat`, `getMessages`, `cleanupTestChats`; `before` runs `runSqlFile("deploy/sql/13_dbchanges_202612071000.sql")` and saves the five config values, `after` restores them). Use `CLOSED: OffHoursSettings = { hours: { openMinutes: 0, closeMinutes: 1, openDays: [1,2,3,4,5,6,7] }, message: "test off hours" }` with the real `new Date()`; `trigger(id, extra?)` builds `{ chat_id: id, sender_type: "user", previous_chat_id: null, chat_data: { user_id: `test-awc-…`, category_id: 1 } }`.

```ts
test("stores the reply and emits it", async () => {
  // true; last message = { system, system, "Maxco Customer Support", "test off hours", {type:"off_hours"} };
  // emitted = [[["chat_<id>"], "new_message"]], payload.sender_type "system", payload.chat_id id
});
test("second message in the same period gets no reply");          // second call false, one off_hours message
test("a reply from an earlier period does not count");             // existing off_hours system message 1500 min old → true
test("two calls at once store one reply");                        // Promise.all of two calls → [true,false] in some order, one message
test("reply follows a message moved to a new ticket");            // previous_chat_id set → rooms ["chat_<id>", "user_<uid>"]
test("only customer messages in Customer Support chats");          // category 2 and 3 → false; sender_type "admin" → false; nothing stored
test("no reply while CS is open or the feature is off");           // settings {0, 1439, all days} → false; settings null → false
test("readOffHoursSettings follows the config rows");              // enabled 0 → null; 1 → hours 480/1380/[1..5] + DEFAULT text
test("blank message turns the feature off");                       // enabled 1, message '  ' → null
```

(The earlier-period message: insert it with SQL, `metadata = JSON_OBJECT('type','off_hours')`, `created_at = NOW() - INTERVAL 1500 MINUTE`.)

- [ ] **Step 2: Run to verify it fails**

Run: `node --import tsx --env-file=.env.local --test test-db/off-hours-reply.test.ts`
Expected: FAIL, `Cannot find module '../src/services/offHoursService.js'`.

- [ ] **Step 3: Implement `src/services/offHoursService.ts`**

Order inside `sendOffHoursReply`: guards (`sender_type === "user"`, `Number(chat_data?.category_id) === 1`) → settings → `closedPeriodStart(settings.hours, now)` (null → false) → transaction: **first** `SELECT id FROM list_chats WHERE id = ? FOR UPDATE` (lock before any plain read, so the check below sees a reply committed by a concurrent call), then the `NOT EXISTS` check for a `system` message with `JSON_UNQUOTE(JSON_EXTRACT(metadata,'$.type')) = 'off_hours'` and `created_at >= periodStart` (pass the `Date`; the pool sends it as UTC), then the insert, commit. After commit: `getChatById`, emit `new_message` with the auto-close notice's payload fields (`metadata { type: "off_hours" }`, `previous_chat_id: null`, `is_new_ticket: false`, `is_just_assigned: false`) to `chat_<id>`, chained `.to(user_<user_id>)` when `msg.previous_chat_id !== null`; then `void sendChatPush({ userId, chatId, title: CS_PUSH_TITLE, body: message })`.

- [ ] **Step 4: Run to verify it passes**

Run: `node --import tsx --env-file=.env.local --test test-db/off-hours-reply.test.ts` then `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/services/offHoursService.ts test-db/off-hours-reply.test.ts
git commit -m "feat(off-hours): store and send the automatic reply once per closed period"
```

---

### Task 4: Wire into send_message and tell the app and CRM

**Files:**
- Modify: `src/sockets/chatSocket.ts` (the `send_message` handler, right after `deliverSentMessage(...)`)
- Modify: `docs/integration-guide-app.md` (~line 199), `docs/integration-guide-crm.md` (~lines 196–208), `docs/live-chat-update-app.md` (~line 102), `docs/live-chat-update-crm.md` (~lines 46, 124)

**Interfaces:**
- Consumes: `sendOffHoursReply` (Task 3). `newMessagePayload` from `chatService.sendMessage` fits `OffHoursTrigger`.

- [ ] **Step 1: Call the service**

After `deliverSentMessage(io, socket, newMessagePayload);` add `void sendOffHoursReply(newMessagePayload).catch((err) => console.error("off-hours reply failed:", err));`. Not awaited: the customer's message and its push never wait for it.

- [ ] **Step 2: Verify build and unit tests**

Run: `npm run build` then `npm test`
Expected: `tsc` exits 0; all suites PASS.

- [ ] **Step 3: Update the guides**

App and CRM guides: a second automated message, `metadata.type = "off_hours"`, sent right after a customer's message in a Customer Support chat outside CS hours (once per closed period); **render every `sender_type: "system"` message as the Automated message bubble whatever its `metadata.type`**; it is not a CS reply (Waiting / Assigned unchanged) and shows as `last_message`. CRM guide config table: the five settings, ships off, and that the backend switches it on once both teams confirm.

- [ ] **Step 4: Manual check (needs a local DB)**

With `off_hours_reply_enabled = 1` and `cs_open_days` set to a day that is not today, send two messages as a user in a CS chat from `test.html`: the automatic message appears once, after the first. Set `off_hours_reply_enabled` back to `0`.

- [ ] **Step 5: Commit**

```bash
git add src/sockets/chatSocket.ts docs/integration-guide-app.md docs/integration-guide-crm.md docs/live-chat-update-app.md docs/live-chat-update-crm.md
git commit -m "feat(off-hours): reply after customer messages; guides for the app and CRM"
```
