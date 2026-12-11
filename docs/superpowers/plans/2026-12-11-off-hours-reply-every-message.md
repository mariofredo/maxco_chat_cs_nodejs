# Off-hours reply on every customer message Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every customer message stored in a Customer Support chat while CS is closed gets the automatic reply, instead of one reply per closed period.

**Architecture:** `sendOffHoursReply` keeps its guards (customer message, category 1, switch on, hours valid, CS closed now) and its insert / emit / push, and drops the "already replied this period?" lookup and the chat-row lock. `closedPeriodStart` then has no caller and is removed. Docs and SQL comments are reworded to the new behavior.

**Tech Stack:** TypeScript (ESM, `tsx`), Node `node:test`, mysql2, Express + Socket.IO. Unit tests: `npm test`. DB tests: `test-db/` (needs `.env.local` with `MYSQLDATABASE`).

**Spec:** `docs/superpowers/specs/2026-12-11-off-hours-reply-every-message-design.md`

## Global Constraints

- Same reply text, `system` message shape (`sender_id 'system'`, `sender_name 'Maxco Customer Support'`, `content_type 1`, `metadata {"type":"off_hours"}`), rooms and push (title "Customer Support") as today. Language logic (`pickReplyText`, `user_country_code`) is not touched.
- No new setting, no new or changed SQL behavior: only comment and `description` text in SQL files changes. `INSERT IGNORE` stays.
- Docs describe the present behavior only, no change history (client docs rule): never write "now", "no longer" or "used to" about the reply frequency.
- Fire-and-forget from `send_message` and error handling in `chatSocket.ts` stay as they are.
- Version stays 1.1.4. Do not commit: the user asks for commits. Leave all changes in the working tree.
- Do not edit `docs/superpowers/specs/2026-12-07-*`, `docs/superpowers/plans/2026-12-07-*` or `dist/`.

## Review Focus

Each line has its test in the task named.

- Three customer messages at once in a closed period: three replies, three emits, none lost or merged (Task 1, `oh-burst`).
- A customer message after a reply already exists in the same period gets a reply again, through the real `send_message` handler (Task 1, wiring test).
- An admin message outside the hours gets no reply, so replies cannot loop (Task 1, existing "only customer messages…" test must still pass).
- A message moved to a new ticket: the reply goes to the new ticket and `user_<id>` room (Task 1, existing test must still pass).
- No country code: English reply, per message (Task 1, existing wiring test must still pass).

---

### Task 1: Reply to every customer message

**Files:**
- Modify: `src/services/offHoursService.ts` (`sendOffHoursReply`, lines 89-148; import list lines 5-12)
- Modify: `src/sockets/chatSocket.ts:37-40` (comment only)
- Test: `test-db/off-hours-reply.test.ts`
- Test: `test-db/off-hours-wiring.test.ts`

**Interfaces:**
- Consumes: `isCsOpen(hours: CsHours, at: Date): boolean` from `src/utils/offHours.ts` (exists); test helpers `insertChat`, `getMessages`, `fakeIO` from `test-db/helpers.ts`.
- Produces: `sendOffHoursReply(msg: OffHoursTrigger, opts?: { now?: Date; settings?: OffHoursSettings | null }): Promise<boolean>`: same signature as today; resolves `true` for every call that stored and sent a reply, `false` only when a guard stops it.

- [ ] **Step 1: Change the tests**

In `test-db/off-hours-reply.test.ts`:
- Replace the test `"second message in the same period gets no reply"` with `"every customer message in a closed period gets a reply"`: two sequential `sendOffHoursReply(trigger(id, "oh-every"), { settings })` calls with one `closedNow()` settings object both resolve `true`, and `(await offHoursMessages(id)).length` is `2`.
- Add `"three customer messages at once get three replies"` (tag `oh-burst`):
  ```ts
  const results = await Promise.all([1, 2, 3].map(() => sendOffHoursReply(trigger(id, "oh-burst"), { settings })));
  assert.deepEqual(results, [true, true, true]);
  assert.equal((await offHoursMessages(id)).length, 3);
  assert.equal(emitted.length, 3);
  ```
- Delete `"a reply from an earlier period does not count"` and `"two calls at once store one reply"`.
- Change the `closedNow()` doc comment to say only that CS is closed now, whenever the suite runs (the "closed period started less than a day ago" part no longer matters).

In `test-db/off-hours-wiring.test.ts`: change the header comment ("gets the automatic reply once" → "gets the automatic reply") and replace the first test with `"every customer message gets the reply in its language"`: send `"halo"`, wait until `offHoursCount(id) === 1`; send `"halo lagi"`, wait until `offHoursCount(id) === 2` (message `"second message gets its own reply"`); then assert the stored messages as `[sender_type, message]` pairs equal `[["user","halo"],["system","test off hours wiring"],["user","halo lagi"],["system","test off hours wiring"]]`.

- [ ] **Step 2: Run the tests to see them fail**

Run: `node --import tsx --env-file=.env.local --test --test-concurrency=1 test-db/off-hours-reply.test.ts test-db/off-hours-wiring.test.ts`
Expected: FAIL in `every customer message in a closed period gets a reply`, `three customer messages at once get three replies` and the wiring test (second call returns `false`; second reply never stored). If every test shows as skipped ("MYSQLDATABASE not set"), stop and tell the user: the DB tests cannot verify this task.

- [ ] **Step 3: Change `sendOffHoursReply` in `src/services/offHoursService.ts`**

Keep the guards and everything from `const chatData = await getChatById(...)` on. Replace the period logic: after reading `settings`, `if (isCsOpen(settings.hours, opts.now ?? new Date())) return false;`. Replace the connection / transaction / `FOR UPDATE` / `replied` lookup block with one `pool.query<ResultSetHeader>` of the existing `INSERT INTO list_messages …` statement (same columns and values), taking `messageId` from `insertId`. Drop `closedPeriodStart` from the imports and add `isCsOpen`. Update the function's doc comment: a reply to every customer message while CS is closed; no once-per-period text, no lock text. Update the comment in `chatSocket.ts` the same way ("(once per closed period)" removed).

- [ ] **Step 4: Run the tests to see them pass**

Run: the command from Step 2, then `node --import tsx --env-file=.env.local --test --test-concurrency=1 test-db/reply-language.test.ts`
Expected: PASS, including the unchanged `"only customer messages in Customer Support chats"`, `"reply follows a message moved to a new ticket"`, `"no reply while CS is open or the feature is off"` and `"a message without a country code gets the English reply"`.

- [ ] **Step 5: Type check**

Run: `npx tsc --noEmit`
Expected: no output.

---

### Task 2: Remove `closedPeriodStart`

**Files:**
- Modify: `src/utils/offHours.ts` (delete `closedPeriodStart` with its doc comment; delete the `DAY_MS` constant it alone uses)
- Test: `test/off-hours/utils.test.ts`

**Interfaces:**
- Consumes: Task 1 (nothing imports `closedPeriodStart` any more).
- Produces: `src/utils/offHours.ts` without `closedPeriodStart`; `isCsOpen`, `parseCsHours`, `isOffHoursReplyEnabled` unchanged.

- [ ] **Step 1: Update the unit tests first**

In `test/off-hours/utils.test.ts`: remove `closedPeriodStart` from the import, delete the test `"closedPeriodStart gives the latest close time"`, and in `"results do not depend on the process time zone"` delete the `closedPeriodStart` assertion and keep the `isCsOpen` one.

- [ ] **Step 2: Remove the helper**

Delete `closedPeriodStart` and `DAY_MS` from `src/utils/offHours.ts`. Run `git grep -n closedPeriodStart -- src test test-db` — expected: no output.

- [ ] **Step 3: Verify**

Run: `npm test` — expected: all pass. Run: `npx tsc --noEmit` — expected: no output.

---

### Task 3: Reword docs, SQL comments and descriptions

**Files (replace the "once per closed period" wording at these places; each says the reply goes out after every customer message outside the hours):**
- Modify: `deploy/DATABASE.md:234` (the `off_hours_reply_enabled` row: "every member message in a Customer Support chat while CS is closed gets `off_hours_reply_message` as a `system` message") and `:236` (drop the sentence "A closed period runs … is one")
- Modify: `deploy/DEPLOYMENT.md:228` ("sent after every such message" in place of "once per closed period per chat")
- Modify: `deploy/sql/13_dbchanges_202612071000.sql:12-13` (header comment) and `:45` (row description)
- Modify: `sql/dbchanges_202612071000.sql:4` (header) and `:44` (row description)
- Modify: `deploy/schema.sql:178` (row description)
- Modify: `docs/integration-guide-app.md:209`, `docs/integration-guide-crm.md:214`, `docs/integration-guide-auto-reply.md:26` (row "How often": "After every user message while CS is closed.") and `:250` (test step 2: "Send another message. Expected: another reply, in the same language."), `docs/live-chat-update-app.md:13`, `docs/live-chat-update-crm.md:23`

**Interfaces:**
- Consumes: Task 1 behavior (every customer message outside the hours gets a reply).
- Produces: new row description, identical in the three SQL places: `Automatic reply to every customer message in a Customer Support chat outside CS hours. It states the hours: change it when the hours change`.

- [ ] **Step 1: Make the edits**

Keep the files' encoding (UTF-8, the SQL files contain `–` and `—`) and line endings; change only the wording named above. In the app guide say a user who writes three times while CS is closed gets three of them.

- [ ] **Step 2: Verify no old wording is left**

Run: `git grep -n -i "closed period" -- . ':!docs/superpowers'`
Expected: no output.
Run: `git grep -n -i "once per" -- docs/integration-guide-app.md docs/integration-guide-crm.md docs/integration-guide-auto-reply.md docs/live-chat-update-app.md docs/live-chat-update-crm.md deploy/DATABASE.md deploy/DEPLOYMENT.md`
Expected: no line about the off-hours reply (other matches, e.g. auto-close, are fine).

- [ ] **Step 3: Verify the SQL files still load and the migration tests pass**

Run: `node --import tsx --env-file=.env.local --test --test-concurrency=1 test-db/migration-13.test.ts test-db/migration-14.test.ts`
Expected: PASS.

---

## Not in this plan

After the user approves the result and asks for it: commit, then a new preprod source zip (`git -c core.autocrlf=false archive …`, see the preprod handover notes) and a new 1.1.4 image / deploy kit. The preprod switch `UPDATE` is already done by the partner.
