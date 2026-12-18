# Audit Hotfixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the audit findings that need no mobile or CRM contract change, on one branch and one PR, with a test for each fix.

**Architecture:** Small pure helpers (`payload.ts`, `paging.ts`, `shutdown.ts`) carry the new rules so they are unit-testable. `app.ts` keeps only wiring: a new `mountApi` puts auth before body parsing, and a new `createShutdown` handles SIGTERM. Controllers and sockets call the helpers. No route, event name, payload shape or `reason` code changes, except the new `413 body_too_large` on non-upload routes.

**Tech Stack:** Node 24, TypeScript 5.9 (ESM, NodeNext, `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), Express 5, Socket.IO 4.8, mysql2 3.24, `node:test` run through `tsx`.

**Spec:** `docs/superpowers/specs/2026-12-18-audit-hotfixes-design.md`

## Global Constraints

- Relative imports end in `.js` (`import { x } from "../utils/payload.js"`), as in the existing code.
- Commit messages follow the repo style: `fix(sockets): …`, `fix(http): …`, `chore: …`, `docs: …`.
- No new runtime dependency. `cors` and `@types/cors` are already installed through `socket.io`; Task 12 only declares them.
- Run **one heavy process at a time** (user's PC rule): never `npm test`, `npm run test:db` and `npm run build` together. Full runs: `npm test -- --test-concurrency=2` and `npm run test:db` (already concurrency 1).
- Single test files: do **not** use `npm test -- <file>`, because the script already holds the glob and the whole suite would run. Use `node --import tsx --test <files>` for `test/`, and `node --import tsx --env-file=.env.local --test --test-concurrency=1 <files>` for `test-db/`. Quote globs.
- Unit tests go under `test/` and must not need a DB. Tests that need MySQL go under `test-db/`, use `hasDb` to skip, and only touch rows whose `user_id` starts with `test-awc-` (see `test-db/helpers.ts`).
- Body limits: default JSON `"1mb"`; upload route `"72mb"`; socket `maxHttpBufferSize` stays `72 * 1024 * 1024`.
- Caps: ids and names in presence and typing at 100 chars; `MAX_PAGE_SIZE = 200`; `MAX_PAGE = 100_000`; devices per user 10; category ids 20 (`MAX_CATEGORY_IDS`); stored file name 120 chars.
- Do not touch: `!chatId && !userId` guards, `chat_room_created` emits, `?api_key=` support, `/uploads` auth, `content_url` handling, `deploy/` partner files, `crmChatService.createNewChat`.
- Do not push, open a PR, bump the version, build an image or touch ECR without the user asking.

## Review Focus

Inputs the spec implies but most likely to bite; each has a test in the owning task.

1. `join_chat` with a **numeric** `chatId` (clients send numbers or strings) must still join `chat_<n>` (Task 2).
2. A browser **CORS preflight** (`OPTIONS`) without an API key must still succeed, now that auth runs before parsing (Task 3).
3. Re-registering the **same FCM token** (a user logging in again) must leave one row, and `"IOS"` must be stored as `ios` (Task 6).
4. `?api_key=` in the query string must still be accepted on REST and sockets after the compare change (Task 9).
5. `page=1e300`, `pageSize="abc"` and `pageSize=1.5` must give valid `LIMIT/OFFSET`, not an SQL error (Task 5).
6. A **second** SIGTERM while shutting down must not run the shutdown twice, and a hung close must still end in `exit(1)` (Task 10).

---

### Task 0: Branch and docs commit

**Files:**
- Commit: `docs/superpowers/specs/2026-12-18-audit-hotfixes-design.md`, `docs/superpowers/plans/2026-12-18-audit-hotfixes.md`

- [ ] **Step 1: Find the base.** Local `main` is stale. Run `git fetch origin` then `git branch -r --contains 6cd2849`. Expected: `origin/main` is listed. That is the base.
- [ ] **Step 2: Create the branch.** `git switch -c fix/audit-hotfixes origin/main`. The two untracked docs move with the checkout. Run `git status --short` and expect only those two files.
- [ ] **Step 3: Commit.** `git add docs/superpowers/specs/2026-12-18-audit-hotfixes-design.md docs/superpowers/plans/2026-12-18-audit-hotfixes.md` then commit `docs: audit triage spec and hotfix plan`.
- [ ] **Step 4: Baseline.** Run `npm test -- --test-concurrency=2`. Expected: all pass. If any test fails before changes, stop and tell the user.

---

### Task 1: Payload helpers

**Files:**
- Create: `src/utils/payload.ts`
- Test: `test/chat/payload.test.ts`

**Interfaces:**
- Produces (used by Tasks 2, 4, 6, 7):
  - `asRecord(data: unknown): Record<string, unknown> | null`
  - `idString(value: unknown): string | null`
  - `boundedString(value: unknown, max: number): string | null`
  - `bodyOf(req: { body?: unknown }): Record<string, unknown>`

- [ ] **Step 1: Write the failing test** `test/chat/payload.test.ts` with these assertions (strict equality):
  - `asRecord`: `undefined`, `null`, `42`, `"x"`, `[]`, `[1]` give `null`; `{ a: 1 }` returns the same object.
  - `idString`: `12` gives `"12"`; `" 12 "` gives `"12"`; `"9007199254740993"` gives itself; `0`, `-1`, `1.5`, `2 ** 53`, `"0012"`, `"1e3"`, `"abc"`, `""`, `{ id: 1 }`, `"9".repeat(20)`, `null` give `null`.
  - `boundedString("  a ", 100)` gives `"a"`; `""`, `"   "`, `5`, `null`, `"a".repeat(101)` give `null`; `"a".repeat(100)` is accepted.
  - `bodyOf`: `{ body: undefined }`, `{ body: null }`, `{ body: [1] }`, `{ body: "x" }` give `{}`; `{ body: { a: 1 } }` returns that object.
- [ ] **Step 2: Run** `node --import tsx --test test/chat/payload.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** the four functions in `src/utils/payload.ts`. `idString` accepts a safe positive integer number, or a trimmed string matching `/^[1-9]\d{0,18}$/`; it returns a string. A plain object means `typeof === "object"`, not `null`, not an array.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(utils): payload helpers for untrusted socket and body input`.

---

### Task 2: Socket handlers survive any payload (SEC-03, SEC-15)

**Files:**
- Modify: `src/sockets/chatSocket.ts` (all four listeners, the `send_message` log line), `src/controllers/chatController.ts:133` (remove `console.log(req.body)`), `src/app.ts` (add the `unhandledRejection` log handler)
- Test: `test/chat/chat-socket-payload.test.ts`

**Interfaces:**
- Consumes: `asRecord`, `idString`, `boundedString` (Task 1).
- Produces: unchanged `registerChatSocket(io: Server, socket: Socket): void`.

- [ ] **Step 1: Write the failing test.** Build a fake `socket` (`id`, `on` storing handlers by event name, `join(room)` adding to a `Set`) and a fake `io` (`to(room)` returning `{ emit }` that records) as in `test/typing/socket.test.ts`. Call `registerChatSocket(io as unknown as Server, socket as unknown as Socket)`. Tests:
  - For each of `join_chat`, `close_chat`, `assigned_admin_chat`, `join_user`, and each bad payload in `[undefined, null, 42, "x", [], {}, { chatId: { id: 1 } }, { chatId: "" }]`: `await handlers[event](payload)` must not reject, the joined set stays empty, and nothing is emitted.
  - `join_chat` with `{ chatId: 12, userId: "u1" }` and with `{ chatId: "12", userId: "u1" }` both join `chat_12` (Review Focus 1).
  - `join_user` with `{ userId: "u1" }` joins `user_u1`.
  - `send_message` with `undefined` and with `null` resolves without throwing (guard, it already passes).
- [ ] **Step 2: Run** `node --import tsx --test test/chat/chat-socket-payload.test.ts`. Expected: FAIL (`undefined`/`null` cases reject with `TypeError`).
- [ ] **Step 3: Implement.** In each of the four listeners read the payload with `asRecord` inside `try/catch` and return silently when validation fails: `join_chat` needs `idString(chatId)` and logs `boundedString(userId, 100)`; `close_chat` needs `idString(chatId)`; `assigned_admin_chat` needs `idString(chatId)` plus `boundedString(adminId, 100)` and `boundedString(adminName, 100)`; `join_user` needs `boundedString(userId, 100)`. Pass the normalised string ids to the services and rooms. Replace `console.log("Received message:", data)` with a log of `chat_id`, `sender_type`, `content_type` read through `asRecord`. In `app.ts` add `process.on("unhandledRejection", (reason) => console.error("[unhandledRejection]", reason))`.
- [ ] **Step 4: Run** the test again. Expected: PASS.
- [ ] **Step 5: Commit** `fix(sockets): ignore malformed payloads instead of crashing the process`.

---

### Task 3: Auth before body parsing (SEC-05)

**Files:**
- Create: `src/routes/mountApi.ts`
- Modify: `src/app.ts` (remove the two global parsers and the two `app.use` lines for `/api/chats` and `/api/client`; call `mountApi`), `src/middleware/bodyErrors.ts` (`jsonBodyErrorHandler`)
- Test: `test/http/mount-api.test.ts`

**Interfaces:**
- Produces:
  - `export const DEFAULT_JSON_LIMIT = "1mb"`, `export const UPLOAD_JSON_LIMIT = "72mb"`, `export const UPLOAD_FULL_PATH = "/api/chats/crm/chat/upload"`
  - `export function mountApi(app: Express, routers: { chatRoutes: Router; clientRoutes: Router }): void`. It mounts `/api/chats` and `/api/client` as `requireApiKey, jsonByRoute, <router>`. `jsonByRoute` uses the 72 MB parser for `POST` with `req.path === "/crm/chat/upload"` on `/api/chats`, otherwise the 1 MB parser.
- Consumes: `requireApiKey` from `src/middleware/apiKey.ts`.

- [ ] **Step 1: Write the failing test.** Start `http.createServer(app).listen(0)` with `app = express(); app.use(cors()); mountApi(app, stubs); app.use(jsonBodyErrorHandler)`. Stub routers answer `200 { reached: true, bodyType: typeof req.body }` for any `POST`. Set `process.env.CHAT_API_KEY = "k"` for the file and restore it after. Use `fetch` and a `{"a":"xxx…"}` body of about 1.5 MB. Tests:
  - No key, 1.5 MB to `/api/chats/x`: status 401, stub not reached.
  - Key `k`, 1.5 MB to `/api/chats/x`: 413 with `reason: "body_too_large"`.
  - Key, 1.5 MB to `POST /api/chats/crm/chat/upload`: 200, `bodyType: "object"`.
  - Key, 1.5 MB to `/api/client/x`: 413 `body_too_large`.
  - Key, small JSON to `/api/client/x`: 200, `bodyType: "object"`.
  - `OPTIONS /api/chats/x` with `Origin` and `Access-Control-Request-Method: POST` and no key: 204 (Review Focus 2).
  - `jsonBodyErrorHandler` called directly with `{ type: "entity.too.large" }` and `req.path === "/api/chats/crm/chat/upload"` answers 413 `reason: "file_too_large"` with `maxBytes`; any other path answers 413 `{ success: false, reason: "body_too_large", message: "Request body too large" }`; a different error calls `next(err)`.
- [ ] **Step 2: Run** `node --import tsx --test test/http/mount-api.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `mountApi` and the new `jsonBodyErrorHandler` branch. `cors(...)` stays the first middleware in `app.ts`; `/`, `/healthz`, `/uploads` stay where they are; `express.urlencoded` is deleted. Keep `jsonBodyErrorHandler` mounted after the routes.
- [ ] **Step 4: Run** the test. Expected: PASS. Then `node --import tsx --test "test/upload/*.test.ts"` and expect PASS (upload error tests still hold).
- [ ] **Step 5: Commit** `fix(http): authenticate before parsing bodies, 1 MB default, 72 MB only on upload`.

---

### Task 4: Error responses (SEC-13)

**Files:**
- Modify: `src/controllers/chatController.ts`, `src/controllers/crmChatController.ts` (every `req.body` read goes through `bodyOf(req)`; remove `error: error` at `chatController.ts:175` and `crmChatController.ts:284`), `src/middleware/bodyErrors.ts` (add `finalErrorHandler`), `src/app.ts` (mount it last)
- Test: `test/chat/controllers-empty-body.test.ts`, `test/http/final-error-handler.test.ts`, `test-db/create-chat-error.test.ts`

**Interfaces:**
- Consumes: `bodyOf` (Task 1).
- Produces: `finalErrorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void`. It logs, answers `500 { success: false, message: "Internal server error" }`, and calls `next(err)` when `res.headersSent`.

- [ ] **Step 1: Write the failing tests.**
  - `controllers-empty-body.test.ts`: call each of `getUserSalesChat`, `editChatStatus`, `updateReadMessages` (chatController) and `getCrmReferredChat`, `getCrmChatMessages` (crmChatController) with `{ body: undefined, params: {}, query: {} }` and a fake `res` that records `status()` and `json()`. Each must resolve and answer status 400 with `success: false`.
  - `final-error-handler.test.ts`: a router that throws, mounted through `mountApi` (Task 3) with `jsonBodyErrorHandler` then `finalErrorHandler`, answers 500 with exactly `{ success: false, message: "Internal server error" }`; with `headersSent = true` the fake `res` path calls `next(err)` and sets no status.
  - `test-db/create-chat-error.test.ts` (skip without DB): call `createChat` with `req.body = { userId: "test-awc-err", userName: "x".repeat(5000) }`. Expect status 500, and `JSON.stringify(body)` contains neither `list_chats` nor `sqlMessage` and has no `error` key. Precondition: MySQL strict mode (default); if the DB truncates instead, the test fails with a clear message.
- [ ] **Step 2: Run** `node --import tsx --test test/chat/controllers-empty-body.test.ts test/http/final-error-handler.test.ts`: expected FAIL. Run `node --import tsx --env-file=.env.local --test --test-concurrency=1 test-db/create-chat-error.test.ts`: expected FAIL.
- [ ] **Step 3: Implement.** Replace `req.body` with `bodyOf(req)` in both controllers (also `req.body.chatId` in the `console.log` of `getCrmChatMessages`). Validation lines stay as they are. Add `finalErrorHandler` and mount it after `jsonBodyErrorHandler`. Run `grep -n "req\.body" src/controllers/chatController.ts src/controllers/crmChatController.ts`: only `bodyOf(req)` lines may remain.
- [ ] **Step 4: Run** the three tests. Expected: PASS.
- [ ] **Step 5: Commit** `fix(http): no SQL details in 500 responses, safe handling of a missing body`.

---

### Task 5: Paging, category ids, single-chat query (SEC-11)

**Files:**
- Create: `src/utils/paging.ts`
- Modify: `src/services/chatService.ts:46-48` and `:224-226`, `src/services/clientChatService.ts:93-95`, `src/services/crmChatService.ts` (the four paged lists at about `:85`, `:157`, `:266`, `:324`; `normalizeCategoryIds` at `:17-29`; `fetchChatById` at `:368`)
- Test: `test/chat/paging.test.ts`, `test/chat/category-ids.test.ts` (append), `test-db/fetch-chat-by-id.test.ts`

**Interfaces:**
- Produces:
  - `export const MAX_PAGE_SIZE = 200`, `export const MAX_PAGE = 100_000`
  - `clampPage(value: unknown, fallback = 1): number`
  - `clampPageSize(value: unknown, fallback: number): number`
  - Rule for both: `n = Math.trunc(Number(value))`; if `n` is not finite or below 1 return `fallback`; else return `Math.min(n, MAX)`.
- Consumes: `parseCategoryIds`, `MAX_CATEGORY_IDS` from `src/utils/categoryIds.ts`.

- [ ] **Step 1: Write the failing tests.**
  - `paging.test.ts`: `clampPageSize(x, 20)` is `20` for `NaN`, `"abc"`, `undefined`, `null`, `0`, `-1`, `0.5`, `Infinity`; `1` for `1.5`; `20` for `"20"`; `200` for `5000` and for `"1e300"`. `clampPage(x)` is `1` for the same bad inputs, `100000` for `"1e300"`, `3` for `"3"` (Review Focus 5).
  - `category-ids.test.ts`: `normalizeCategoryIds` with 100 000 numbers returns at most `MAX_CATEGORY_IDS` ids; `"1,2"` gives `[1, 2]`; `["1.5"]`, `"abc"`, `[]` and `undefined` all give the same default as `normalizeCategoryIds(undefined)`.
  - `fetch-chat-by-id.test.ts` (DB, regression guard for the CTE scope): insert two chats with `insertChat`, one message each with `insertMessage` (chat A 10 minutes ago, chat B 1 minute ago). `fetchChatById(A)` must return `last_message_time` equal to `SELECT MAX(created_at) FROM list_messages WHERE chat_id = A`.
- [ ] **Step 2: Run** `node --import tsx --test test/chat/paging.test.ts test/chat/category-ids.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add `paging.ts`. In each site replace the local `limit`/`currentPage`/`offset` math with `clampPageSize(pageSize, <that site's default>)` and `clampPage(page)`, keeping the existing defaults (20 for `fetchUserChats` and the CRM lists, 50 for messages and the support thread) and `offset = (page - 1) * limit`. `normalizeCategoryIds` becomes `parseCategoryIds(input)` with the fallback to `DEFAULT_CATEGORY_IDS` when empty (widen its parameter to `unknown`). In `fetchChatById` add `WHERE chat_id = ?` inside the `last_msg_chat` CTE and pass `chatId` twice.
- [ ] **Step 4: Run** the unit files (expected PASS), then `node --import tsx --env-file=.env.local --test --test-concurrency=1 test-db/fetch-chat-by-id.test.ts test-db/user-chats-filter.test.ts test-db/support-thread.test.ts` (expected PASS, they pin the paged behaviour).
- [ ] **Step 5: Commit** `fix(api): cap page size, category ids and scope the single-chat query`.

---

### Task 6: Device cap and validation (SEC-08)

**Files:**
- Modify: `src/services/deviceService.ts`, `src/controllers/deviceController.ts`
- Test: `test/push/devices.test.ts`, `test-db/devices.test.ts`

**Interfaces:**
- Produces: `export const MAX_DEVICES_PER_USER = 10`; `export function normalizePlatform(platform: string): "android" | "ios"` (trimmed, case-insensitive `ios` gives `"ios"`, anything else `"android"`).
- Behaviour: `registerDevice` still deletes the token, inserts, then deletes the user's rows beyond the newest 10 (`ORDER BY updated_at DESC, id DESC`, derived-table `DELETE … id NOT IN (SELECT id FROM (…LIMIT ?) AS keep)`). `getUserDevices` adds `LIMIT ?` with `MAX_DEVICES_PER_USER`. The controller answers `400 { success: false, message: "userId or token is too long" }` when `userId` is over 100 chars or `token` over 1024, after the existing missing-field check and before any service call.

- [ ] **Step 1: Write the failing tests.**
  - `devices.test.ts`: `normalizePlatform` gives `"ios"` for `"IOS"` and `" ios "`, and `"android"` for `"android"`, `"web"`, `""`, `"x".repeat(50)`. Controller `registerDevice` with a 1025-char token, then with a 101-char `userId`, answers 400 and does not reach the DB (fake `res`; a valid short pair is not tested here).
  - `test-db/devices.test.ts` (clean `list_user_devices` where `user_id LIKE 'test-awc-%'` before and after): registering 12 tokens for `test-awc-dev` leaves 10 rows and they are the newest 10; registering the same token twice leaves one row (Review Focus 3); `getUserDevices` returns at most 10.
- [ ] **Step 2: Run** `node --import tsx --test test/push/devices.test.ts` and `node --import tsx --env-file=.env.local --test --test-concurrency=1 test-db/devices.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as described above. The controller passes `normalizePlatform(String(platform))` to the service. No transaction is added (same as today).
- [ ] **Step 4: Run** both. Expected: PASS.
- [ ] **Step 5: Commit** `fix(push): at most 10 devices per user, validate token and platform`.

---

### Task 7: Presence and typing string caps (SEC-12)

**Files:**
- Modify: `src/sockets/presenceSocket.ts` (`nonEmptyString` and its callers), `src/sockets/typingSocket.ts` (`normalizeChatId`, `nonEmptyString`, `senderName`)
- Test: `test/presence/socket.test.ts` (append), `test/typing/socket.test.ts` (append)

**Interfaces:** Consumes `boundedString` from Task 1 (or keeps local helpers with a shared `MAX_ID_LENGTH = 100`). Producing no new exports.

- [ ] **Step 1: Write the failing tests** using the existing `setup()` helpers.
  - Presence: `presence_register` with a 101-char `adminId` and `teams: ["customer_support"]` joins no room; with 100 chars it joins `presence_admins`. `presence_user_register` with a 101-char `userId` emits no presence event; with 100 chars it does.
  - Typing: with the sender in the room, a 101-char `senderId` records nothing; a 101-char `chatId` records nothing; a 150-char `senderName` is relayed cut to exactly 100 chars.
- [ ] **Step 2: Run** `node --import tsx --test test/presence/socket.test.ts test/typing/socket.test.ts`. Expected: FAIL on the new cases.
- [ ] **Step 3: Implement** the 100-char cap: ids over 100 chars are rejected like any other malformed payload; `senderName` is sliced to 100.
- [ ] **Step 4: Run** the same command. Expected: all PASS.
- [ ] **Step 5: Commit** `fix(sockets): cap presence and typing identifiers at 100 characters`.

---

### Task 8: Ticket randomness and `updated_at` (SEC-16)

**Files:**
- Modify: `src/utils/helper.ts`; `src/services/chatService.ts:186` and `:194` only if the DB test fails first
- Test: `test/chat/random-numeric-string.test.ts`, `test-db/chat-status-updates.test.ts`

**Interfaces:** `randomNumericString(length: number): string` unchanged (A-Z0-9, same length).

- [ ] **Step 1: Write the failing tests.**
  - `random-numeric-string.test.ts`: with `mock.method(Math, "random", () => { throw new Error("Math.random used"); })`, `randomNumericString(12)` returns a 12-char string matching `/^[A-Z0-9]{12}$/`. Restore the mock in `afterEach`.
  - `test-db/chat-status-updates.test.ts` (DB, clean with `cleanupTestChats`): `insertChat({ tag: "upd1", status: "pending" })`, then `assignAdminToChat(String(id), "adm1", "Agent")` resolves `true` and the row has `admin_id = "adm1"` and `status = "active"` (use `getChat`); `updateChatStatus(String(id), "closed")` resolves `true`.
- [ ] **Step 2: Run** `node --import tsx --test test/chat/random-numeric-string.test.ts` (expected FAIL) and `node --import tsx --env-file=.env.local --test --test-concurrency=1 test-db/chat-status-updates.test.ts`. If the DB test **passes**, the `list_chats.updated_at` column exists in the live schema: leave `chatService.ts` alone, keep the test as a guard, and in the spec's section 3 change the SEC-16 row to say the `updated_at` claim is false. If it fails with `ER_BAD_FIELD_ERROR`, continue.
- [ ] **Step 3: Implement.** `randomNumericString` uses `randomInt(0, characters.length)` from `node:crypto`. If the DB test failed, remove `, updated_at = NOW()` from `updateChatStatus` and `assignAdminToChat`.
- [ ] **Step 4: Run** both tests. Expected: PASS.
- [ ] **Step 5: Commit** `fix(chat): crypto-random ticket ids, drop the missing updated_at column from list_chats updates` (adjust the message if the DB part was dropped).

---

### Task 9: Constant-time key compare (SEC-06, compare only)

**Files:**
- Modify: `src/middleware/apiKey.ts` (replace the private `timingSafeEqual`; call sites in `requireApiKey`, `requireAdminKey`, `requireSocketApiKey`)
- Test: `test/middleware/api-key.test.ts`

**Interfaces:** Private `secretsEqual(supplied: string, expected: string): boolean`. It hashes both with SHA-256 and compares with `crypto.timingSafeEqual`. It must call `crypto.timingSafeEqual` through the default import (`import crypto from "node:crypto"`), so tests can spy on it.

- [ ] **Step 1: Write the failing test.** Set `CHAT_API_KEY` for the file, restore after. `mock.method(crypto, "timingSafeEqual")` before each case:
  - `requireApiKey` with header `x-api-key` of a different length than the server key: 401, spy called once.
  - Same key in `x-api-key`, in `Authorization: Bearer`, and in `req.query.api_key`: `next` called, no status set (Review Focus 4).
  - No key at all: 401, spy not called.
  - `requireSocketApiKey` with `handshake.auth.api_key` wrong: `next` called with an `Error`, spy called; with `handshake.query.api_key` right: `next()` with no argument.
- [ ] **Step 2: Run** `node --import tsx --test "test/middleware/*.test.ts"`. Expected: FAIL (spy never called).
- [ ] **Step 3: Implement** `secretsEqual` and use it in the three places. Keep every key source as it is.
- [ ] **Step 4: Run** `node --import tsx --test "test/middleware/*.test.ts"`. Expected: PASS, including the existing `admin-key.test.ts`.
- [ ] **Step 5: Commit** `fix(auth): compare API keys with crypto.timingSafeEqual on SHA-256 digests`.

---

### Task 10: Graceful shutdown (SEC-14)

**Files:**
- Create: `src/utils/shutdown.ts`
- Modify: `src/app.ts`
- Test: `test/http/shutdown.test.ts`

**Interfaces:**
- Produces:
  - `type ShutdownDeps = { stopTimers: () => void; closeServer: (done: () => void) => void; closePool: () => Promise<unknown>; exit: (code: number) => void; log?: (message: string) => void; forceAfterMs?: number }` (default `forceAfterMs` 8000)
  - `createShutdown(deps: ShutdownDeps): (signal: string) => void`
- Behaviour: first call logs, calls `stopTimers`, then `closeServer`; its callback runs `closePool` (a rejection is logged), then `exit(0)`. A timer of `forceAfterMs` calls `exit(1)` if that has not finished, and is cleared on normal completion (`unref`'d too). Later calls are ignored.
- `app.ts` wiring: keep the stop handle from `startNonOverlappingInterval(runAutoClose, 60_000)`; `closeServer` is `(done) => io.close(() => done())` (Socket.IO 4 also closes the HTTP server); `closePool` is `() => pool.end()`; register `process.on("SIGTERM")` and `process.on("SIGINT")`.

- [ ] **Step 1: Write the failing test** with fake deps recording calls into one ordered array:
  - Order is `stopTimers`, `closeServer`, `closePool`, `exit(0)`.
  - Calling the shutdown twice runs `closeServer` once (Review Focus 6).
  - `closeServer` that never calls back with `forceAfterMs: 20` leads to `exit(1)` within 100 ms.
  - A `closePool` that rejects still ends in `exit(0)` and logs the error.
  - Normal path with `forceAfterMs: 30`, waiting 80 ms: `exit` was called exactly once, with `0`.
- [ ] **Step 2: Run** `node --import tsx --test test/http/shutdown.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `createShutdown` and the `app.ts` wiring.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `fix(app): shut down cleanly on SIGTERM and SIGINT`.

---

### Task 11: `/uploads` header and file name cap (SEC-10, partial)

**Files:**
- Modify: `src/routes/mountApi.ts` (add `uploadsStatic`), `src/app.ts` (use it for `/uploads`), `src/utils/chatFileStorage.ts` (`safeFileName`)
- Test: `test/http/uploads-static.test.ts`, `test/upload/chat-file-storage.test.ts` (append)

**Interfaces:**
- Produces: `uploadsStatic(root = "uploads"): RequestHandler`, which is `express.static(root, { setHeaders })` adding `X-Content-Type-Options: nosniff`.
- `safeFileName` keeps today's character rules and path stripping, then: if the result is over 120 chars and has a dot after position 0, keep the extension (the last 10 chars at most, dot included) and cut the base so the total is 120; if there is no usable extension, cut to 120.

- [ ] **Step 1: Write the failing tests.**
  - `uploads-static.test.ts`: create a temp dir with `a.png`; serve `uploadsStatic(dir)` on an ephemeral port. `GET /a.png` is 200 with `x-content-type-options: nosniff` and the same bytes; `GET /missing.png` is 404.
  - `chat-file-storage.test.ts`: `safeFileName("a".repeat(300) + ".png")` has length 120 and ends with `.png`; `safeFileName("a".repeat(300))` has length 120; the existing path-traversal and character cases still pass; a 300-char name ending `.png` goes through `validateUpload` and the returned `safeName` is 120 chars.
- [ ] **Step 2: Run** `node --import tsx --test test/http/uploads-static.test.ts "test/upload/*.test.ts"`. Expected: FAIL.
- [ ] **Step 3: Implement** both. No new rejection reason and no change for 0-byte files.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `fix(uploads): nosniff on served files, cap stored file names at 120 characters`.

---

### Task 12: Hardening and hygiene

**Files:**
- Modify: `src/config/db.ts`, `package.json`, `package-lock.json`, `.gitignore`, `.dockerignore`

- [ ] **Step 1: DB option.** Add `stringifyObjects: true` to `mysql.createPool` in `src/config/db.ts`.
- [ ] **Step 2: Declare dependencies.** Run `npm ls cors @types/cors` and note the installed versions. Add `cors` to `dependencies` and `@types/cors` to `devDependencies` as caret ranges of those versions; remove `@types/socket.io`. Run `npm install --package-lock-only`. Run `git diff --stat package-lock.json`: expect only the root entries and the removed `@types/socket.io` entry to change. If other packages change, revert the lockfile and tell the user.
- [ ] **Step 3: Ignore files.** Add `backup-*.sql` and `*.sql.gz` to `.gitignore` and `.dockerignore`.
- [ ] **Step 4: Verify.** `npm run build`. Expected: exit 0, no TypeScript errors.
- [ ] **Step 5: Commit** `chore: stringifyObjects, declare cors, drop @types/socket.io, ignore SQL backups`.

---

### Task 13: Full verification and handover

**Files:** none changed.

- [ ] **Step 1: Unit tests.** `npm test -- --test-concurrency=2`. Expected: all pass.
- [ ] **Step 2: DB tests.** `npm run test:db`. Expected: all pass (this needs the local DB in `.env.local`). Run it alone.
- [ ] **Step 3: Build.** `npm run build`. Expected: exit 0.
- [ ] **Step 4: Live check.** First make sure nothing listens on port 3999. Start `CHAT_API_KEY=plan-check PORT=3999 node --env-file=.env.local dist/app.js` in the background and note its PID. Then:
  - `curl -s -o /dev/null -w "%{http_code}" -X POST -H "Content-Type: application/json" --data-binary @<2 MB JSON file> http://localhost:3999/api/chats/x` expects `401`.
  - The same with `-H "X-API-Key: plan-check"` expects `413`.
  - `curl http://localhost:3999/healthz` expects `{"ok":true}`.
  - Stop the server by its PID.
- [ ] **Step 5: Manual upload check (user, optional).** With `test.html` against a running server, upload a file near 50 MB to confirm the 72 MB upload route still works. It is not run here to spare memory.
- [ ] **Step 6: Report and stop.** Run `git log --oneline origin/main..HEAD` and summarise to the user: commits, test counts, anything dropped (for example the `updated_at` item). Ask before pushing, opening the PR, or starting a 1.1.8 release (version bump, kit zip, no ECR push).
