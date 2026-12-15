# Integration Guide: CS Hours from the CRM

What the CRM builds so that admin can read and change the Customer Support (CS) hours for each weekday, and what ops sets on the server for it to work.

- **Audience:** the CRM team (the settings screen and the CRM backend's access check), and backend / ops (one environment variable and one SQL file).
- **Backend:** image `maxco-chat-cs:1.1.5`, with SQL file 15 (`15_dbchanges_202612111000.sql`).
- **Full contract:** `docs/integration-guide-crm.md`, subsection "CS hours from the CRM". This guide is the part of it the CRM builds, with the reasons and a test recipe.
- **Related:** `docs/integration-guide-auto-reply.md` (the automatic reply that uses these hours).

**Who does what:**

| Team | Work |
|---|---|
| CRM frontend | A screen with seven day rows: open or closed, and two times (section 5). It reads and saves the week by calling the chat server, with the admin key it gets from the access check (sections 2 to 4). |
| CRM backend | The access check for the Operating Hours function. It gives the admin key to the screen only when the user has the right (section 4). |
| Backend / ops | Sets `CHAT_ADMIN_API_KEY`, gives the same value to the CRM backend, runs SQL file 15, deploys the image (section 7). |

## 1. How the hours work

- The hours are one setting for the whole Customer Support team, for **each weekday**: one window (`open` to `close`) or closed all day. Monday and Saturday can differ.
- Times are **WIB** (UTC+7, no daylight saving), whatever the time zone of the admin's browser.
- CS is open from `open` up to, but not including, `close`. At `close` it is already closed.
- A window is inside one day: `open` is before `close`, from `00:00` to `23:59`. There is no window across midnight and no 24-hour day; the longest is `00:00` to `23:59`.
- At least one day is open.
- Holidays and one-off dates are not known. To close for a holiday, close that weekday for the day and open it again after.
- When a user writes to CS **outside** the hours (a closed day, or outside the window), the server sends the automatic reply after every message. Inside the hours there is no automatic reply. (The reply is on when the setting `off_hours_reply_enabled` is `1`, as shipped.) The reply text can state the saved hours by itself (section 6).
- A saved change applies from the next user message. No restart.

## 2. Read the week

```
GET /api/chats/crm/config
Header: X-API-Key
```

```
{ "success": true, "data": {
    "maxWaitingMinutes": 30,
    "csHours": [
      { "day": 1, "open": "08:00", "close": "23:00" },
      { "day": 2, "open": "08:00", "close": "23:00" },
      { "day": 3, "open": "08:00", "close": "23:00" },
      { "day": 4, "open": "08:00", "close": "23:00" },
      { "day": 5, "open": "08:00", "close": "23:00" },
      { "day": 6, "open": null, "close": null },
      { "day": 7, "open": null, "close": null }
] } }
```

| Field | Meaning |
|---|---|
| `csHours` | Seven entries, Monday first. `null` instead of the array when the stored hours cannot be read (section 5). |
| `day` | `1` = Monday ... `7` = Sunday. |
| `open`, `close` | `"HH:MM"`, 24-hour, zero-padded. Both `null` on a closed day. |
| `maxWaitingMinutes` | Another setting that the same call returns. Unrelated to the hours. |

Reading needs only the shared `X-API-Key` (when the server has `CHAT_API_KEY` set). It works whatever the state of `CHAT_ADMIN_API_KEY`.

## 3. Save the week

```
PUT /api/chats/crm/cs-hours
Headers: X-API-Key, X-Admin-Key
{ "csHours": [ ...seven entries as above... ] }
```

The save **replaces the whole week**. Send all seven days, even those that did not change. All seven are written together or not at all. Two saves at the same time leave one complete week, the last one.

The server accepts the week when:

- `csHours` is an array of exactly seven entries, one for each `day` 1 to 7, in any order;
- on each entry, `open` and `close` are both `null` (closed) or both `"HH:MM"` from `00:00` to `23:59`;
- `open` is before `close`;
- at least one day is open.

| Status | Body | What to do |
|---|---|---|
| `200` | `{ success: true, data: { csHours: [...] } }` | Saved. `data.csHours` is the week as stored: show it. |
| `400` | `{ success: false, message }` | The week is not valid. Nothing is changed. Show `message`; it names the first problem. |
| `401` | `{ error: "Unauthorized", message }` | `X-API-Key` or `X-Admin-Key` is missing or wrong. Nothing is changed. If ops changed the admin key after the screen got it, ask the access check for the key again and save once more. If it fails again, show admin a general error and tell ops. |
| `403` | `{ error: "Forbidden", message }` | The chat server has no `CHAT_ADMIN_API_KEY`, so saving is turned off. Ask ops (section 7). Reading still works. |
| `500` | `{ success: false, message: "Internal server error" }` | The hours could not be written. Nothing is changed. Try again; if it keeps failing, ask the backend team to read the server log. |

The `401` and `403` bodies have `error` and `message` and **no** `success` field. Branch on the HTTP status, not on `success`.

Examples of the `400` message:

| Sent | `message` |
|---|---|
| six entries | `csHours must have exactly seven entries, one per day 1 to 7 (got 6)` |
| `day` 1 twice | `day 1 appears more than once` |
| `open` set, `close` `null` on day 3 | `day 3: open and close must both be set or both be null` |
| `close` `"24:00"` on day 2 | `day 2: open and close must be HH:MM between 00:00 and 23:59` |
| `open` equal to or after `close` on day 2 | `day 2: open must be before close` |
| all days closed | `at least one day must be open` |

Monday to Friday 08:00 to 23:00, Saturday 09:00 to 13:00, Sunday closed:

```
curl -X PUT "https://<chat-server>/api/chats/crm/cs-hours" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: <CHAT_API_KEY>" \
  -H "X-Admin-Key: <CHAT_ADMIN_API_KEY>" \
  -d '{ "csHours": [
    { "day": 1, "open": "08:00", "close": "23:00" },
    { "day": 2, "open": "08:00", "close": "23:00" },
    { "day": 3, "open": "08:00", "close": "23:00" },
    { "day": 4, "open": "08:00", "close": "23:00" },
    { "day": 5, "open": "08:00", "close": "23:00" },
    { "day": 6, "open": "09:00", "close": "13:00" },
    { "day": 7, "open": null, "close": null }
  ] }'
```

The server does not record who saved the week. The save does not pass through the CRM backend, so if the CRM needs an audit trail, the screen reports each saved week to the CRM backend.

## 4. The admin key

Saving needs a second key, `X-Admin-Key`, on top of the shared `X-API-Key`.

**Why.** The mobile app holds the shared key, and a key inside an app can be extracted. The chat server's REST calls carry no user identity. With only the shared key, anyone who has the app's key could call the save and change when CS is "open" and the hours every user reads in the automatic reply. The admin key is never in the mobile app: the CRM gives it only to a user who has the Operating Hours right.

**How the screen gets it.**

- The server's `.env` has `CHAT_ADMIN_API_KEY=<value>`. Use a long random value that differs from `CHAT_API_KEY`, for example `openssl rand -hex 32`.
- The CRM backend has the same value in its configuration. Its access check (`POST /mbr/{memberId}/function/{functionId}/access`, function `1091000`, Operating Hours) returns it as `adminKey`, only when `hasAccess` is `true`.
- The screen calls the access check when it opens. It sends the returned `adminKey` as the `X-Admin-Key` header on the save, together with `X-API-Key`. When `hasAccess` is `false` the screen does not offer the save.

**What the screen does with it.**

- Keep it in memory only. Do not write it to local storage, cookies, the URL, a log or analytics, and never put it in the mobile app.
- The person who receives the key can see it. It stays valid until ops changes it, also for a person whose right is removed later, so give the right only to people who may change the hours.
- The chat server checks the two keys, not the person. The access check is what decides who receives the key.

**When it is not set.** An empty or missing `CHAT_ADMIN_API_KEY` turns saving off: every save is answered `403` and nothing is written. There is no open mode for this key. Reading, and the automatic reply, are not affected.

**Changing it.** Change the value in the server's `.env`, run `docker compose up -d` so the app picks it up, then change it in the CRM backend. Saves fail with `401` in between, and a screen that holds the old key gets `401` until it asks the access check again.

## 5. The screen

A settings screen with seven rows, Monday first:

```
Customer Support hours (WIB)

Mon  [x] Open   08:00 – 23:00
Tue  [x] Open   08:00 – 23:00
Wed  [x] Open   08:00 – 23:00
Thu  [x] Open   08:00 – 23:00
Fri  [x] Open   08:00 – 23:00
Sat  [x] Open   09:00 – 13:00
Sun  [ ] Closed

                                   [ Save ]
```

- **Load** with `GET /api/chats/crm/config` when the screen opens.
- **Each row:** an open/closed switch and two time inputs, 24-hour, shown only when the day is open. Send `null` / `null` for a closed day.
- **Check before sending**, with the same rules as section 3, so most mistakes never reach the server: `open` before `close`, at least one day open. Still show the server's `message` on a `400`.
- **Save** sends all seven days to `PUT /api/chats/crm/cs-hours` with `X-API-Key` and `X-Admin-Key` (section 4). Disable the button while the call runs. On `200`, show the returned week; on `400`, show `message` and keep the form as it is.
- **Say that times are WIB** on the screen, next to the title.
- **When `csHours` is `null`**, the stored hours cannot be read and the server sends no automatic reply until a valid week is saved. Show a notice, fill the form with a proposal (for example Monday to Friday 08:00 to 23:00, the rest closed) and let admin confirm and save.
- **When the save answers `403`**, show that saving is turned off on the server and to ask ops; do not offer a retry.
- Optional: show a preview of what users read, using the examples in section 6.

## 6. What users read

The automatic reply text has a placeholder, `{schedule}`. The server replaces it with the saved hours, in the language of the text, so the reply is right whenever admin changes the week. The four texts (`id_ID`, `en_US`, `zh_CN`, `zh_HK`) ship with it. For example, the Indonesian text:

> Halo, terima kasih telah menghubungi Customer Support Maxco Futures. Layanan kami tersedia **{schedule}**. Saat ini di luar jam operasional — …

What `{schedule}` becomes for a few weeks:

| Saved week | `id_ID` | `en_US` |
|---|---|---|
| Mon–Fri 08:00–23:00 | `08.00–23.00 WIB (Senin–Jumat)` | `08.00–23.00 WIB (Monday–Friday)` |
| Mon–Fri 08:00–23:00, Sat 09:00–13:00 | `Senin–Jumat 08.00–23.00 WIB, Sabtu 09.00–13.00 WIB` | `Monday–Friday 08.00–23.00 WIB, Saturday 09.00–13.00 WIB` |
| Mon, Wed, Fri 08:00–17:00 | `08.00–17.00 WIB (Senin, Rabu, Jumat)` | `08.00–17.00 WIB (Monday, Wednesday, Friday)` |
| Mon–Thu 08:00–17:00, Fri 08:00–11:30 | `Senin–Kamis 08.00–17.00 WIB, Jumat 08.00–11.30 WIB` | `Monday–Thursday 08.00–17.00 WIB, Friday 08.00–11.30 WIB` |
| Every day 09:00–21:00 | `09.00–21.00 WIB (setiap hari)` | `09.00–21.00 WIB (every day)` |

In Chinese: `08.00–23.00 WIB（周一至周五）` (`zh_CN`) and `08.00–23.00 WIB（星期一至星期五）` (`zh_HK`); the same week with Saturday reads `周一至周五 08.00–23.00 WIB，周六 09.00–13.00 WIB`.

How it is written:

- Days with the same window are grouped. Three or more days in a row become a range (`Senin–Jumat`); others are listed (`Senin, Rabu, Jumat`).
- One group reads `<hours> (<days>)`; several groups read `<days> <hours>`, separated by commas.
- Closed days are not named. A user who writes on a closed day gets the reply with the days that are open.
- Hours are written `HH.MM–HH.MM WIB`.

The reply texts are settings in the database (`off_hours_reply_message` for Indonesian, and `off_hours_reply_message_en_us`, `_zh_cn`, `_zh_hk`), changed by SQL, not by this API. A text **without** `{schedule}` is sent as it is and keeps its own fixed hours: if someone rewrites a text with the hours typed in, that language no longer follows the CRM. Which text a user gets follows the country code the app sends (`docs/integration-guide-auto-reply.md`).

## 7. Backend / ops

1. Load the 1.1.5 image and set `APP_IMAGE` in `.env`.
2. Set `CHAT_ADMIN_API_KEY` in `.env` (section 4) if the CRM should save the hours. Without it, reading works and saving answers `403`.
3. Stop the app, run `run-sql.sh` (it includes file 15), then `docker compose up -d`. File 15 prints `7  4` (the second number is lower for each reply text that was edited by hand). Details: `deploy/DEPLOYMENT.md`.
4. Give the same `CHAT_ADMIN_API_KEY` to the CRM backend, for its access check, and nobody else.

Run file 15 together with the 1.1.5 image. File 15 writes the seven rows from the previous hours (Monday to Friday 08:00 to 23:00 unless they were changed) and puts `{schedule}` in the four reply texts; an older image would send the placeholder as written. A database that has not run file 15 still works on the 1.1.5 image with its previous hours and texts, but a week saved from the CRM does not reach the texts until file 15 has run.

The seven settings are `cs_hours_1` ... `cs_hours_7` in `list_chat_config` (Monday to Sunday, `HH:MM-HH:MM` or `closed`). They can still be changed by SQL; the CRM shows what is stored. If any of the seven is missing or not valid, or every day is closed, the hours are unreadable: no automatic reply is sent, the server log has a warning, and `csHours` is `null`. See `deploy/DATABASE.md`.

## 8. How to test

Do it on preprod, in this order. The automatic reply must be on (`off_hours_reply_enabled` = `1`). Use a user whose Customer Support chat you can write in (`docs/integration-guide-auto-reply.md`, section 6, shows how to send a message as a user; use the save above instead of the SQL update there).

1. **Read.** `GET /api/chats/crm/config` returns `data.csHours` with seven entries.
2. **No admin key.** `PUT` without `X-Admin-Key` answers `401` (or `403` when the server has no `CHAT_ADMIN_API_KEY`), and a following `GET` shows the same week.
3. **Wrong week.** `PUT` with six entries answers `400` with a message, and the week is unchanged.
4. **Save.** `PUT` with both keys and a valid week answers `200`; `GET` returns that week.
5. **Closed day.** Save a week in which **today's weekday (WIB)** is closed. As the user, send a message to Customer Support: it is answered with an automated `system` message, `metadata.type` `off_hours`, and its text states the saved days and hours.
6. **Open day.** Save a week in which today is open and the current time is inside the window. A new message from the user gets **no** automatic reply.
7. **Boundary.** Save a window that ends in a few minutes. A message before `close` gets no reply, a message at or after `close` gets one.
8. **Put the real hours back** with a last `PUT`.

## 9. Checklist

- [ ] The admin key comes only from the CRM access check, when `hasAccess` is `true`. The screen keeps it in memory and sends it as `X-Admin-Key` with `X-API-Key`.
- [ ] The screen has seven rows, sends all seven on every save, and says the times are WIB.
- [ ] A `400` shows the server's `message`; `401` and `403` are told apart by the HTTP status.
- [ ] `csHours: null` is handled (notice, proposal, save).
- [ ] Ops has set `CHAT_ADMIN_API_KEY` and run file 15 with the 1.1.5 image.
- [ ] Section 8 passed on preprod.

## Reference

| What | Where |
|---|---|
| Read the week | `GET /api/chats/crm/config` → `data.csHours` |
| Save the week | `PUT /api/chats/crm/cs-hours`, body `{ "csHours": [seven entries] }` |
| Headers | `X-API-Key` (shared); `X-Admin-Key` (save only) |
| Server settings | `CHAT_API_KEY`, `CHAT_ADMIN_API_KEY` (`.env`); `cs_hours_1` ... `cs_hours_7` (`list_chat_config`) |
| Placeholder | `{schedule}` in `off_hours_reply_message`, `_en_us`, `_zh_cn`, `_zh_hk` |
| Full CRM contract | `docs/integration-guide-crm.md`, "CS hours from the CRM" |
| The automatic reply | `docs/integration-guide-auto-reply.md` |
| SQL and deployment | `deploy/DEPLOYMENT.md`, `deploy/DATABASE.md` |
