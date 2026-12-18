# Security audit triage and safe hotfixes

Date: 2026-12-18
Status: design approved, implementation plan not written yet
Source: `SECURITY_AUDIT_REPORT_OPSI2.md` (external white-box report against 1.1.7, commit `6cd2849`)

## 1. Background

The report lists 16 findings. It was written on another checkout (its links point to `/Users/evan/...`), so line numbers are approximate. Every finding was checked against this repository before any decision was made. The result is in section 3.

This spec covers two things:

1. The verdict per finding (section 3).
2. The fixes that need **no change to the mobile app or CRM contract** (section 4).

Everything that does need a client or CRM change is listed as a follow-up (section 5) and is not touched here.

## 2. Goals and non-goals

Goals:

- A single bad Socket.IO frame can no longer stop the server.
- No unauthenticated caller can make the server buffer a 72 MB body.
- Errors no longer leak SQL or stack details in HTTP responses.
- Obvious unbounded inputs get a cap.
- Known small bugs and hygiene items from the report are fixed.

Non-goals:

- Per-user authentication, roles, signed tokens (SEC-01).
- Authenticated `/uploads` (SEC-04).
- Any change to a documented request or response shape, event name, event payload, or error `reason` code.
- A release. No version bump, no kit zip, no ECR push. That is a separate decision after the PR is merged.

## 3. Triage verdicts

| ID | Verdict | Decision |
|---|---|---|
| SEC-01 shared `CHAT_API_KEY` for app and CRM | Real, by design. The mobile app holds the key. Fixing it needs tokens minted by the member and CRM backends. | Follow-up |
| SEC-02 mysql2 object injection | **False** for the locked `sql-escaper` 1.5.1. Objects expand into assignments only inside a `SET ?` list, and no query in `src/` uses `SET ?`. `WHERE id = ?` with `{"id":1}` becomes `'[object Object]'`. Checked by running `mysql2.format`. | Hardening only (4.6) |
| SEC-03 socket handlers crash on missing payload | Real. `join_chat`, `close_chat`, `assigned_admin_chat`, `join_user` destructure `data` unguarded, and `src/` has no `unhandledRejection` handler. | Fix (4.1) |
| SEC-04 `/uploads` has no auth | Real, by design. The app loads attachments by URL without headers. | `nosniff` only (4.6). Auth is a follow-up |
| SEC-05 72 MB parsers run before auth | Real. `app.ts` mounts `express.json` and `express.urlencoded` at 72 MB before `requireApiKey`. | Fix (4.2) |
| SEC-06 fail-open when key unset, query-string key, compare | Partly. Open mode is deliberate (preprod runs open, documented). The custom compare is real. Query-string keys are used by existing clients. | Compare fix (4.6). Rest is a follow-up |
| SEC-07 `io.emit("chat_room_created")` to everyone | Real, but it is a documented contract (`docs/live-chat-update-crm.md:38`). CRM joins `presence_admins` only inside the live chat menu, so scoping the event would hide new tickets elsewhere. | Follow-up, needs a CRM change |
| SEC-08 FCM token hijack, >500 tokens, off-hours push flood | Device cap is real. Hijack by `userId` is a consequence of SEC-01. The reply on every off-hours message is a product decision (2026-12-11). | Device cap (4.4). Rest is a follow-up or by design |
| SEC-09 arbitrary `content_url` and `metadata` in `send_message` | Real. The CRM sends the URL returned by upload, so a strict check risks breaking it. | Follow-up |
| SEC-10 extension-only upload checks, name length, static headers | Real. Magic-byte checks risk rejecting valid files. `Content-Disposition: attachment` changes how PDFs open. A new rejection reason would be a contract change. | Name cap and `nosniff` (4.6). Rest is a follow-up |
| SEC-11 unbounded paging, category ids, full-table CTE | Real | Fix (4.4), except the list CTEs and `GET /api/chats/active` (follow-up) |
| SEC-12 unbounded strings in presence and typing relay | Real | Fix (4.4) |
| SEC-13 `error: error`, unguarded `req.body`, dead `&&` guard | Real. The `&&` guard is wrong, but fixing it turns a silent 200 into a 400. | Leak and body fixes (4.3). The `&&` guard is a follow-up |
| SEC-14 compose and container hardening | SIGTERM handling is real. Compose items change the partner kit (loopback bind, root password, TLS). | SIGTERM fix (4.6). Rest is a follow-up |
| SEC-15 logging and `localStorage` in `test.html` | Real, low. Logging a whole `send_message` includes base64 files. | Logging fix (4.1). `test.html` is a follow-up |
| SEC-16 `Math.random`, CRM ticket race, `updated_at` | `Math.random` is real. The race is real but needs its own design. `updated_at`: `deploy/schema.sql` and migrations give `list_chats` no such column. Confirmed on 2026-12-18 with a DB test: both updates fail with `ER_BAD_FIELD_ERROR`, so `assigned_admin_chat` and `PUT` status never worked. | `randomInt` fix and `updated_at` fix (4.5). Race is a follow-up |

Report section 3 (supply chain and deploy):

- Fix: declare `cors` and `@types/cors`, remove `@types/socket.io`, ignore `backup-*.sql` (4.6).
- Follow-up: unpinned base images, source maps and `.d.ts` in the image, `NO_BACKUP` default in `run-sql.sh`, `check-endpoints.sh` exit code on open mode, the `null` origin warning in CORS.

## 4. Design

One branch `fix/audit-hotfixes` off `main`, one commit per theme below, one PR. Each unit gets its tests first, in the existing style: `node:test`, unit tests in `test/`, DB tests in `test-db/`.

### 4.1 Socket payload guards (SEC-03, SEC-15)

New `src/utils/payload.ts`:

- `asRecord(data: unknown): Record<string, unknown> | null`. Returns `null` for anything that is not a plain object (`undefined`, `null`, arrays, primitives).
- `idString(value: unknown): string | null`. A safe positive integer or a string of digits (at most 19 chars). Returns it as a trimmed string. Everything else gives `null`. Chat ids are BIGINT and clients send numbers or strings, so both are accepted.
- `boundedString(value: unknown, max: number): string | null`. A non-empty trimmed string of at most `max` chars, else `null`.
- `bodyOf(req): Record<string, unknown>`. `req.body` when it is a plain object, else `{}` (used in 4.3).

`src/sockets/chatSocket.ts`:

- `join_chat`, `close_chat`, `assigned_admin_chat`, `join_user` read the payload through `asRecord` inside `try/catch`. A payload that fails validation returns silently, with no emit, the same way `presenceSocket` and `typingSocket` already behave.
  - `join_chat`: `chatId` via `idString` is required. `userId` is only logged, via `boundedString(…, 100)`.
  - `close_chat`: `chatId` required.
  - `assigned_admin_chat`: `chatId` via `idString`, `adminId` and `adminName` via `boundedString(…, 100)`, all required.
  - `join_user`: `userId` via `boundedString(…, 100)`, required.
- `send_message` keeps passing `data` to `chatService.sendMessage`. A non-object `data` already throws inside the existing `try`, and the `catch` uses `data?.chat_id`. The only change is to remove `console.log("Received message:", data)`. Replace it with a log of `chat_id`, `sender_type`, `content_type` only. Also remove `console.log(req.body)` in `createChat` (`chatController.ts:133`).
- `src/app.ts` adds `process.on("unhandledRejection", log)`. It only logs. It is a safety net, not a substitute for the guards.

Tests (unit, no DB): fake socket with a handler map, as in the presence tests. Each of the four handlers is called with `undefined`, `null`, `42`, `"x"`, `[]`, `{}`, `{chatId: {id: 1}}`. Each call must not throw, must return a promise that resolves, and must not call a service or join a room. A valid payload still joins the room.

### 4.2 Body parsers behind auth (SEC-05)

New `src/routes/mountApi.ts` exporting `mountApi(app, { chatRoutes, clientRoutes })`, so the order is testable without starting the server:

```
app.use("/api/chats",  requireApiKey, jsonByRoute, chatRoutes)
app.use("/api/client", requireApiKey, jsonByRoute, clientRoutes)
```

- `jsonByRoute` picks `express.json({ limit: "72mb" })` when the request is `POST` and `req.path === "/crm/chat/upload"`, otherwise `express.json({ limit: "1mb" })`.
- `express.urlencoded` is removed. Nothing in `src/`, `test/`, `test.html`, `docs/` or the deploy scripts posts a form. This is the only behaviour removal in this spec: a client that posts form-encoded bodies would get an empty `req.body`.
- `app.ts` calls `mountApi` in place of the two global parsers and the two `app.use` lines. `cors` stays first, so preflight is unaffected. `/uploads`, `/`, `/healthz` stay as they are.
- `jsonBodyErrorHandler` keeps the existing `file_too_large` JSON 413 only when `req.path === "/api/chats/crm/chat/upload"`. Any other `entity.too.large` answers `413 { success: false, reason: "body_too_large", message: "Request body too large" }`.
- Socket `maxHttpBufferSize` stays 72 MiB. Mobile sends base64 files through `send_message`.
- When `CHAT_API_KEY` is unset the server runs open by design, so the upload parser is reachable without a key. Same as today.

Tests (unit, ephemeral port, stub routers, `CHAT_API_KEY` set):

- 2 MB body, no key, to `/api/chats/x`: 401 and the body is not parsed.
- 2 MB body, valid key, to `/api/chats/x`: 413 `body_too_large`.
- 2 MB body, valid key, to `POST /api/chats/crm/chat/upload`: reaches the stub router.
- A small JSON body with a valid key reaches the stub router with `req.body` set.

### 4.3 Error responses (SEC-13)

- Remove `error: error` from `createChat` (`chatController.ts:175`) and `createUserServiceChat` (`crmChatController.ts:284`). The `console.error` before it stays.
- Every `req.body` read in `chatController.ts` and `crmChatController.ts` goes through `bodyOf(req)`, including the ones outside a `try`. Validation after that is unchanged, so missing fields behave as before.
- New `finalErrorHandler` in `src/middleware/bodyErrors.ts`, mounted last in `app.ts`. It logs the error and answers `500 { success: false, message: "Internal server error" }`. An error that carries a 4xx `status` or `statusCode` (malformed JSON from a client) keeps that status and answers `{ success: false, message }` with the error's own message when `err.expose` is true, otherwise `"Bad request"`. If headers are already sent it calls `next(err)`.
- The `!chatId && !userId` guards are not changed.
- The socket events `close_chat` and `assigned_admin_chat` echo the ids exactly as the client sent them. `join_user`, `join_chat` and the `assigned_admin_chat` admin id accept a string or a safe positive integer, as before. `assignAdminToChat` now adds `AND status <> 'closed'` so a late event cannot reopen a closed chat (before the `updated_at` fix the statement always failed, so it never wrote at all).

Tests: a mysql2-style error with `sql`, `sqlMessage`, `code` thrown from the service must not appear in the 500 body of either controller. A POST with no `Content-Type` to each of the affected handlers answers its normal 400 (or 200 where it did) and not an HTML error page.

### 4.4 Limits (SEC-11, SEC-12, SEC-08)

Paging. New `src/utils/paging.ts` with `MAX_PAGE_SIZE = 200`, `MAX_PAGE = 100000`, `clampPage(value, fallback)` and `clampPageSize(value, fallback)`. Both truncate to an integer, fall back when the value is not finite or below 1, and cap. Each caller keeps its own default (20, 50, …), so default behaviour is unchanged. All places that compute `LIMIT/OFFSET` use them: `fetchUserChats`, `fetchChatMessagesPage` (`chatService.ts`), `fetchSupportThread` (`clientChatService.ts`), and the four paged lists in `crmChatService.ts`. The cap of 200 sits above every value in `docs/` and `test.html` (largest is 100).

Category ids. `normalizeCategoryIds` calls `parseCategoryIds` (cap 20, whole numbers above 0, deduplicated) and keeps its fallback to `DEFAULT_CATEGORY_IDS` when the result is empty.

Single-chat CTE. `fetchChatById` (`crmChatService.ts`) adds `WHERE chat_id = ?` inside the `last_msg_chat` CTE so one room no longer ranks every message. Same columns, same result.

Devices.
- `registerDevice` keeps at most 10 devices per user. After the insert it deletes the user's older rows beyond the newest 10 (derived-table `DELETE`, ordered by `updated_at DESC, id DESC`).
- `getUserDevices` adds `LIMIT 10`.
- `platform` is normalised to `"android"` or `"ios"`, anything else becomes the current default `"android"`.
- The controller answers 400 `{ success: false, message }` when `userId` or `token` is longer than its column in `deploy/schema.sql` (it would fail in MySQL anyway).

Presence and typing. Strings longer than 100 chars are rejected: `adminId` and `userId` in `presenceSocket.ts`, `senderId` and `chatId` in `typingSocket.ts`. A `senderName` over 100 chars is cut to 100, so the indicator still shows.

Tests: paging helper table test (NaN, 0, -1, 1.5, `1e300`, `"abc"`, 5000, `"20"`). `normalizeCategoryIds` with 100 000 entries gives at most 20 ids. The CTE change is covered by an existing-style `test-db` check that `fetchChatById` still returns the last message of that chat and not another's. Device test (DB): registering 12 tokens leaves 10, newest kept. Presence and typing: a 101-char id is ignored.

### 4.5 Bugs (SEC-16)

- `src/utils/helper.ts`: `randomNumericString` uses `crypto.randomInt(0, characters.length)` instead of `Math.random()`. Output format is unchanged.
- `updated_at` in `updateChatStatus` and `assignAdminToChat` (`chatService.ts:186, 194`). First write a `test-db` test that calls `assignAdminToChat` and `updateChatStatus` on a real chat. If it fails with `ER_BAD_FIELD_ERROR`, remove `, updated_at = NOW()` from both queries and keep the test. If it passes, the column exists in the live schema, the report is wrong on this point, and this item is dropped with a note in section 3.

### 4.6 Hardening and hygiene

- `src/config/db.ts`: `stringifyObjects: true`. It does not change today's behaviour. It keeps a future driver upgrade from turning objects into SQL.
- `src/middleware/apiKey.ts`: the key comparison hashes both values with SHA-256 and compares with `crypto.timingSafeEqual`, so length no longer leaks. `requireApiKey`, `requireAdminKey` and `requireSocketApiKey` all use it. Where each key is read from stays as is, including `?api_key=`.
- `src/app.ts`: graceful shutdown on `SIGTERM` and `SIGINT`. Stop the auto-close timer (`startNonOverlappingInterval` gets a stop handle if it has none), call `io.close()` (Socket.IO 4 also closes the attached HTTP server), then `pool.end()`, then `process.exit(0)`. A timer unref'd at 8 s forces `process.exit(1)`, inside Docker's 10 s stop grace. The shutdown is a function that takes its dependencies, so a test can call it with fakes.
- `src/app.ts`: `/uploads` gets `setHeaders` adding `X-Content-Type-Options: nosniff`. Nothing else about how files are served changes.
- `src/utils/chatFileStorage.ts`: `safeFileName` caps the result at 120 chars and keeps the extension (up to 10 chars). Existing path-traversal cases stay as they are. No new rejection reason is added, and 0-byte files are still accepted as before.
- `package.json`: add `cors` `^2.8.5` to `dependencies` and `@types/cors` to `devDependencies` (both already installed through `socket.io`), remove `@types/socket.io`. Refresh the lockfile with `npm install --package-lock-only`. `npm run build` must still pass.
- `.gitignore` and `.dockerignore`: add `backup-*.sql` and `*.sql.gz`.

## 5. Follow-ups, not in this PR

Each needs a client, CRM or partner change, or its own design:

1. Per-user tokens and roles (SEC-01), device-token ownership, admin-only CRM routes. Until then, anyone holding the shared key can register tokens for any `userId`. The 10-device cap (4.4) bounds that, but it also lets such a caller push a victim's real tokens out with 10 junk registrations until the victim's app registers again. Before the cap the same caller could add tokens without limit, and past 500 tokens stop the push for that user altogether, so the cap is the smaller risk, not a new one.
2. Authenticated or signed `/uploads` (SEC-04).
3. `chat_room_created` scoped to a CRM room (SEC-07). The CRM must join that room first, so ship both sides together, or emit to both for a transition.
4. Fail-closed when `CHAT_API_KEY` is unset in production, drop `?api_key=` (SEC-06), `check-endpoints.sh` exit code.
5. `content_url` and `metadata` validation in `send_message` (SEC-09), magic-byte checks, `Content-Disposition: attachment`, random token in stored names. Do the naming together with the pending per-user upload folder work, because both change `writeChatFile`.
6. `!chatId && !userId` guards (SEC-13), the unlocked `crmChatService.createNewChat` race and the open-promotion race (SEC-16), the list CTEs and `GET /api/chats/active` paging (SEC-11).
7. Partner kit: compose loopback bind, separate MySQL root password, `MYSQL_SSL`, `NO_BACKUP` default (SEC-14, report section 3.3).
8. Image: pinned base image digests, source maps and `.d.ts` in the image, `test.html` `localStorage` key, a warning for the `null` CORS origin.

## 6. Verification

- `npm test` for unit tests, `npm run test:db` for DB tests, `npm run build` for the type check, each run once and on its own, never at the same time. Ad hoc runs use `--test-concurrency=2` at most.
- Manual check after the build, against a local server with a key set: an `emit("join_user")` with no argument leaves the process running, and a 2 MB POST without a key answers 401.

Done when: all unit and DB tests pass, the build passes, each item in section 4 has a test that failed before the change (except the behaviour-preserving ones: the `fetchChatById` CTE scope, `stringifyObjects`, and the package, ignore-file and `/uploads` header changes, which get a regression guard or a build check instead), and no documented request, response, event or `reason` code changed apart from the new `body_too_large` 413 on non-upload routes.
