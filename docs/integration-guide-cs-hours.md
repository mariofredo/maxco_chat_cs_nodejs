# Integration Guide: CS Hours from the CRM

What the CRM builds so that admin can read and change the Customer Support (CS) hours for each weekday, and what ops runs on the server for it to work.

- **Audience:** the CRM team (the settings screen), and backend / ops (one SQL file and the image).
- **Backend:** image `maxco-chat-cs:1.1.5`, with SQL file 15 (`15_dbchanges_202612111000.sql`).
- **Full contract:** `docs/integration-guide-crm.md`, subsection "CS hours from the CRM". This guide is the part of it the CRM builds, with the reasons and a test recipe.
- **Related:** `docs/integration-guide-auto-reply.md` (the automatic reply that uses these hours).

**Who does what:**

| Team | Work |
|---|---|
| CRM app | A screen with seven day rows: open or closed, and two times (section 4). It reads and saves the week with the shared `X-API-Key`, like the rest of the CRM live chat (sections 2 and 3). |
| Backend / ops | Runs SQL file 15 and deploys the image (section 6). |

## 1. How the hours work

- The hours are one setting for the whole Customer Support team, for **each weekday**: one window (`open` to `close`) or closed all day. Monday and Saturday can differ.
- Times are **WIB** (UTC+7, no daylight saving), whatever the time zone of the admin's browser.
- CS is open from `open` up to, but not including, `close`. At `close` it is already closed.
- A window is inside one day: `open` is before `close`, from `00:00` to `23:59`. There is no window across midnight and no 24-hour day; the longest is `00:00` to `23:59`.
- At least one day is open.
- Holidays and one-off dates are not known. To close for a holiday, close that weekday for the day and open it again after.
- When a user writes to CS **outside** the hours (a closed day, or outside the window), the server sends the automatic reply after every message. Inside the hours there is no automatic reply. (The reply is on when the setting `off_hours_reply_enabled` is `1`, as shipped.) The reply text can state the saved hours by itself (section 5).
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
| `csHours` | Seven entries, Monday first. `null` instead of the array when the stored hours cannot be read (section 4). |
| `day` | `1` = Monday ... `7` = Sunday. |
| `open`, `close` | `"HH:MM"`, 24-hour, zero-padded. Both `null` on a closed day. |
| `maxWaitingMinutes` | Another setting that the same call returns. Unrelated to the hours. |

Reading needs only the shared `X-API-Key` (when the server has `CHAT_API_KEY` set).

## 3. Save the week

```
PUT /api/chats/crm/cs-hours
Header: X-API-Key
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
| `401` | `{ error: "Unauthorized", message }` | `X-API-Key` is missing or wrong. Nothing is changed. Check the key the app sends; do not retry. |
| `500` | `{ success: false, message: "Internal server error" }` | The hours could not be written. Nothing is changed. Try again; if it keeps failing, ask the backend team to read the server log. |

The `401` body has `error` and `message` and **no** `success` field. Branch on the HTTP status, not on `success`.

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

The chat server checks only `X-API-Key`: it does not know who is logged in to the CRM, and it does not record who saved the week. Show the screen only to people who may change the hours. If the CRM needs an audit trail, write it on the CRM side.

## 4. The screen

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
- **Save** sends all seven days with `PUT /api/chats/crm/cs-hours`. Disable the button while the call runs. On `200`, show the returned week; on `400`, show `message` and keep the form as it is.
- **Say that times are WIB** on the screen, next to the title.
- **When `csHours` is `null`**, the stored hours cannot be read and the server sends no automatic reply until a valid week is saved. Show a notice, fill the form with a proposal (for example Monday to Friday 08:00 to 23:00, the rest closed) and let admin confirm and save.
- Optional: show a preview of what users read, using the examples in section 5.

## 5. What users read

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

## 6. Backend / ops

1. Load the 1.1.5 image and set `APP_IMAGE` in `.env`.
2. Stop the app, run `run-sql.sh` (it includes file 15), then `docker compose up -d`. File 15 prints `7  4` (the second number is lower for each reply text that was edited by hand). Details: `deploy/DEPLOYMENT.md`.

Saving the hours is protected like every other CRM call: by `CHAT_API_KEY`. Keep it set. With no `CHAT_API_KEY` the server is open to anyone who can reach it.

Run file 15 together with the 1.1.5 image. File 15 writes the seven rows from the previous hours (Monday to Friday 08:00 to 23:00 unless they were changed) and puts `{schedule}` in the four reply texts; an older image would send the placeholder as written. A database that has not run file 15 still works on the 1.1.5 image with its previous hours and texts, but a week saved from the CRM does not reach the texts until file 15 has run.

The seven settings are `cs_hours_1` ... `cs_hours_7` in `list_chat_config` (Monday to Sunday, `HH:MM-HH:MM` or `closed`). They can still be changed by SQL; the CRM shows what is stored. If any of the seven is missing or not valid, or every day is closed, the hours are unreadable: no automatic reply is sent, the server log has a warning, and `csHours` is `null`. See `deploy/DATABASE.md`.

## 7. How to test

Do it on preprod, in this order. The automatic reply must be on (`off_hours_reply_enabled` = `1`). Use a user whose Customer Support chat you can write in (`docs/integration-guide-auto-reply.md`, section 6, shows how to send a message as a user; use the save above instead of the SQL update there).

1. **Read.** `GET /api/chats/crm/config` returns `data.csHours` with seven entries.
2. **No key.** With `CHAT_API_KEY` set on the server, `PUT` without `X-API-Key` answers `401`, and a following `GET` (with the key) shows the same week.
3. **Wrong week.** `PUT` with six entries answers `400` with a message, and the week is unchanged.
4. **Save.** `PUT` with `X-API-Key` and a valid week answers `200`; `GET` returns that week.
5. **Closed day.** Save a week in which **today's weekday (WIB)** is closed. As the user, send a message to Customer Support: it is answered with an automated `system` message, `metadata.type` `off_hours`, and its text states the saved days and hours.
6. **Open day.** Save a week in which today is open and the current time is inside the window. A new message from the user gets **no** automatic reply.
7. **Boundary.** Save a window that ends in a few minutes. A message before `close` gets no reply, a message at or after `close` gets one.
8. **Put the real hours back** with a last `PUT`.

## 8. Checklist

- [ ] The CRM app sends `X-API-Key` on the read and the save, and shows the screen only to people who may change the hours.
- [ ] The screen has seven rows, sends all seven on every save, and says the times are WIB.
- [ ] A `400` shows the server's `message`; a `401` is told apart by the HTTP status.
- [ ] `csHours: null` is handled (notice, proposal, save).
- [ ] Ops has run file 15 with the 1.1.5 image, and `CHAT_API_KEY` is set.
- [ ] Section 7 passed on preprod.

## Reference

| What | Where |
|---|---|
| Read the week | `GET /api/chats/crm/config` → `data.csHours` |
| Save the week | `PUT /api/chats/crm/cs-hours`, body `{ "csHours": [seven entries] }` |
| Header | `X-API-Key` (shared), on the read and the save |
| Server settings | `CHAT_API_KEY` (`.env`); `cs_hours_1` ... `cs_hours_7` (`list_chat_config`) |
| Placeholder | `{schedule}` in `off_hours_reply_message`, `_en_us`, `_zh_cn`, `_zh_hk` |
| Full CRM contract | `docs/integration-guide-crm.md`, "CS hours from the CRM" |
| The automatic reply | `docs/integration-guide-auto-reply.md` |
| SQL and deployment | `deploy/DEPLOYMENT.md`, `deploy/DATABASE.md` |
