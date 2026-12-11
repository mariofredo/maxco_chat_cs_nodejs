# Integration Guide: Automatic Replies (App and CRM)

How the mobile app and the CRM implement the automatic messages the server writes in Customer Support chats:

- the **auto-close message**, when CS has replied and the user stays silent;
- the **off-hours reply**, when a user writes while Customer Support is closed;
- the **language** of both, from the user's country code.

**Backend:** image `maxco-chat-cs:1.1.4`, with SQL files 13 and 14 (`13_dbchanges_202612071000.sql`, `14_dbchanges_202612081000.sql`).

**Code samples:** the samples are Dart sketches for `socket_io_client`. They were **not compiled or run**, so check them against the package version you use.

**Who does what:**

| Team | Work |
|---|---|
| Mobile app | Draw automated messages (section 3.1), send `country_code` (3.2), handle the auto-close (3.3). |
| CRM | Draw automated messages (section 4). Often nothing else, see the check at the start of section 4. |
| Backend / ops | Settings, and switching the off-hours reply on where a database has it off (section 5). |

## 1. The automated messages

| | Auto-close message | Off-hours reply |
|---|---|---|
| **When** | CS replied, then the user wrote nothing for `auto_close_minutes` (10). | A user writes to Customer Support while CS is closed (by default Mon–Fri 08.00–23.00 WIB). |
| **How often** | Once, when the ticket closes. | After every user message while CS is closed. |
| **Then** | The ticket is closed (`chat_closed`, reason `auto_no_reply`). | The ticket stays open; CS answers in working hours. |
| **`metadata.type`** | `auto_close` | `off_hours` |
| **Chats** | Customer Support (`category_id = 1`) only | Customer Support only |
| **Status** | On (`auto_close_minutes = 10`) | **Off** until the app and CRM are ready (section 5) |

Both messages are written in the user's language (section 3.2), with English as the fallback. Both also go out as a push notification titled "Customer Support".

## 2. What an automated message looks like

It arrives as a normal `new_message`, in the chat room `chat_<id>`:

```json
{
  "id": 812,
  "chat_id": 10,
  "sender_id": "system",
  "sender_type": "system",
  "sender_name": "Maxco Customer Support",
  "content_type": 1,
  "message": "Hello, thank you for contacting Maxco Futures Customer Support. ...",
  "content_url": null,
  "metadata": { "type": "off_hours" },
  "created_at": "2026-12-08T03:21:07.000Z",
  "is_just_assigned": false,
  "chat_data": { "id": 10, "chat_ticket": "...", "status": "pending", "user_country_code": "en_US", "...": "chat row" },
  "previous_chat_id": null,
  "is_new_ticket": false
}
```

Rules for both teams:

- **Recognize it by `sender_type == "system"`**, never by `metadata.type`. More types may be added later, and each one should still look like an automated message.
- It is **not** a message from the user and **not** a CS reply. Never draw it as either side's bubble.
- It is stored like any other message, so it also comes back in chat history and as the last message of a list row.
- **`metadata` may be a JSON string.** Live socket events carry an object, but REST rows can carry a JSON string. Parse both forms:

```dart
import 'dart:convert';

Map<String, dynamic>? parseMetadata(dynamic raw) {
  if (raw is Map) return Map<String, dynamic>.from(raw);
  if (raw is String && raw.isNotEmpty) {
    try {
      final value = jsonDecode(raw);
      if (value is Map) return Map<String, dynamic>.from(value);
    } catch (_) {}
  }
  return null;
}
```

## 3. Mobile app

### 3.1 Draw the Automated message bubble

Use one bubble style for every `system` message, in three places:

| Where | How to recognize it |
|---|---|
| Live (`new_message`) | `m['sender_type'] == 'system'` |
| Chat history (`GET /api/chats/:chatId/messages`, `GET /api/client/chat/support-thread/:userId`) | `m['sender_type'] == 'system'` |
| Chat list row (`GET /api/chats/user/:userId`) | `row['last_message_sender_id'] == 'system'` |

```dart
socket.on('new_message', (data) {
  final m = Map<String, dynamic>.from(data);
  if (m['sender_type'] == 'system') {
    addBubble(AutomatedBubble(
      title: 'Automated message',
      text: m['message'] as String,
      // UTC: ISO with Z here; the auto-close message carries the close time as
      // "YYYY-MM-DD HH:mm:ss" (docs/integration-guide-app.md, "Times")
      time: parseServerTime(m['created_at'].toString()),
    ));
    return;
  }
  // user / admin messages: unchanged
});

DateTime parseServerTime(String v) => DateTime.parse(v.endsWith('Z') ? v : '${v}Z').toLocal();
```

```text
┌──────────────────────────────────────────┐
│ You:  Hi, is anyone there?               │
│ ⏱ AUTOMATED MESSAGE                      │
│   Hello, thank you for contacting Maxco  │
│   Futures Customer Support. Our service  │
│   is available 08.00–23.00 WIB …         │
└──────────────────────────────────────────┘
```

The off-hours reply can also arrive when the user's message was moved to a new ticket. In that case it goes to `chat_<new id>` and `user_<userId>`, and its `chat_id` is the new ticket. Handle the user's message first, as `docs/integration-guide-app.md` section 9.2 describes, and the reply then lands in the right conversation.

### 3.2 Send `country_code` with every message

Add `country_code` to every `send_message` the user sends. Its value is the app language:

| App language | `country_code` | Automated messages in |
|---|---|---|
| Bahasa Indonesia | `id_ID` | Indonesian |
| English | `en_US` | English |
| 简体中文 | `zh_CN` | Simplified Chinese |
| 繁體中文 | `zh_HK` | Traditional Chinese |

```dart
void sendText(String text) {
  socket.emit('send_message', {
    'chat_id': currentChatId,
    'sender_id': userId,          // string
    'sender_type': 'user',
    'sender_name': userName,
    'content_type': 1,
    'message': text,
    'country_code': appLocale,    // 'id_ID', 'en_US', 'zh_CN' or 'zh_HK'
  });
}
```

Send it on file messages too (`content_type: 2`). The server:

- keeps the latest code on the chat, returned as `chat_data.user_country_code`;
- does not change the stored code when `country_code` is missing or is any other value (`ID`, `id-ID` and `zh-hk` are accepted; `id`, `en_GB` and `zh_TW` are ignored);
- writes in English when the chat has no code.

**After a language change**, the next message carries the new code, and the next automated message follows it. Do not wait for a new ticket. A new ticket opened by a message gets that message's code.

The off-hours reply is written right after the user's message, so it uses the code sent with that same message.

### 3.3 Auto-close: the ticket closes

After the auto-close message, the server sends `chat_closed`:

```json
{ "chatId": 10, "chatData": { "...": "chat row, status closed" }, "reason": "auto_no_reply" }
```

- Draw "Ticket #… is closed" below the automated message. `created_at` of the automated message is the close time, so it sorts before the line.
- **Keep the input enabled.** The user's next message opens a new ticket by itself (`docs/integration-guide-app.md` section 9.2).
- Ignore a `chat_closed` for a chat that is not the current Customer Support chat.

### 3.4 Push notification

Both automated messages are also pushed (when push is on):

- title `Customer Support`;
- body = the message text;
- data `{ "type": "chat", "chat_id": "10" }`.

Open the Customer Support conversation on tap, as for any chat push.

## 4. CRM

**Check first:** if the CRM already shows every `sender_type: "system"` message as an automated message, whatever its `metadata.type` (as built for the auto-close in 1.1.1), **nothing has to change**. The off-hours reply and the language need no CRM code. Otherwise:

### 4.1 Draw automated messages

| Where | How to recognize it |
|---|---|
| Live (`new_message`) and the conversation (`POST /api/chats/crm/messages`) | `m['sender_type'] == 'system'` |
| List rows (Waiting, Assigned, Closed) | `parseMetadata(row['last_message_metadata'])?['type']` is `auto_close` or `off_hours` |

Draw it centered or in a neutral style, labelled "Automated message", never as the user's message or as a CS reply.

### 4.2 What the CRM does not do

- **Waiting and Assigned stay as they are.** The server does not count an automated message as a CS reply: a chat answered only by the off-hours reply stays in Waiting.
- **Send nothing new.** The CRM never sends `country_code`; only the app does.
- **Do not reply to it.** CS answers the user's message during working hours, as usual.

### 4.3 Optional: show the user's language

`chat_data.user_country_code` (`id_ID`, `en_US`, `zh_CN`, `zh_HK`, or `null` before the app sends it) is in the chat row. Showing it next to the user's name, for example `ID` or `繁`, tells CS which language the user reads. This is optional.

## 5. Settings (backend / ops)

Settings live in `list_chat_config`. They are read on every message (the auto-close job every minute), so no restart is needed.

| Key | Shipped value | Meaning |
|---|---|---|
| `auto_close_minutes` | `10` | Minutes of user silence after a CS reply; `0` = auto-close off. |
| `off_hours_reply_enabled` | `1` | `1` = off-hours reply on, anything else = off. |
| `cs_hours_1` ... `cs_hours_7` | `08:00-23:00` (Monday to Friday), `closed` (Saturday, Sunday) | CS hours for each weekday, WIB; `cs_hours_1` is Monday. Each is `HH:MM-HH:MM` or `closed`; on a closed day every user message gets the reply. The CRM saves them (`docs/integration-guide-crm.md`, "CS hours from the CRM"). Holidays are not known. |

Backend for the hours and `{schedule}`: image `maxco-chat-cs:1.1.5`, with SQL file 15 (`15_dbchanges_202612111000.sql`).

The texts, at most 255 characters each:

| Code | Auto-close message | Off-hours reply |
|---|---|---|
| `en_US`, and no code | `auto_close_message` | `off_hours_reply_message_en_us` |
| `id_ID` | `auto_close_message_id_id` | `off_hours_reply_message` |
| `zh_CN` | `auto_close_message_zh_cn` | `off_hours_reply_message_zh_cn` |
| `zh_HK` | `auto_close_message_zh_hk` | `off_hours_reply_message_zh_hk` |

- `{name}` and `{minutes}` in an auto-close text are filled in by the server.
- An empty text falls back to English.
- `{schedule}` in an off-hours text is replaced by the saved hours, written in the language of that text, for example `08.00–23.00 WIB (Senin–Jumat)`, `08.00–23.00 WIB (Monday–Friday)`, `08.00–23.00 WIB（周一至周五）` or `08.00–23.00 WIB（星期一至星期五）`. Days with different hours follow one another (`Monday–Friday 08.00–23.00 WIB, Saturday 09.00–13.00 WIB`), and a closed day is not named. The shipped texts use it.
- A text without `{schedule}` is sent as it is and keeps its own fixed hours, so change it when the hours change.

**Switching the off-hours reply on or off:** SQL file 13 adds the switch turned on, and never changes a switch that is already there. Check it with:

```sql
SELECT config_value FROM list_chat_config WHERE config_key = 'off_hours_reply_enabled';
```

Where it reads `0`, turn it on (and back off with `'0'`):

```sql
UPDATE list_chat_config SET config_value = '1' WHERE config_key = 'off_hours_reply_enabled';
```

## 6. How to test

Use a **test or preprod database**, never production, and put every value back afterwards.

**Off-hours reply at any time of day.** Close CS for all of today (WIB). Note the values of the `cs_hours_*` rows first, then close today's weekday:

```sql
SELECT config_key, config_value FROM list_chat_config WHERE config_key LIKE 'cs\_hours\_%';
UPDATE list_chat_config SET config_value = '1' WHERE config_key = 'off_hours_reply_enabled';
UPDATE list_chat_config SET config_value = 'closed' WHERE config_key = 'cs_hours_<today: 1 = Monday ... 7 = Sunday>';
```

1. From the app, with the language set to 繁體中文, send a message to Customer Support. Expected: right after it, an Automated message in Traditional Chinese.
2. Send another message. Expected: another reply, in the same language.
3. Use a user with another language, or an app build without `country_code`. Expected: Indonesian for `id_ID`, English without a code.
4. In the CRM, check the same chat: the reply shows as an automated message, and the chat is still in Waiting.

**Auto-close in about two minutes:**

```sql
UPDATE list_chat_config SET config_value = '1' WHERE config_key = 'auto_close_minutes';
```

1. The user sends a message, and CS replies from the CRM.
2. The user writes nothing for about two minutes. Expected: an Automated message in the user's language, then "Ticket #… is closed", with the input still enabled.
3. The user writes again. Expected: a new ticket opens.

**Put the values back:**

```sql
UPDATE list_chat_config SET config_value = '10' WHERE config_key = 'auto_close_minutes';
UPDATE list_chat_config SET config_value = '<the value you noted>' WHERE config_key = 'cs_hours_<today: 1 = Monday ... 7 = Sunday>';
```

`test.html` shows automated messages, but it cannot send `country_code`. Test the language part from the app.

## 7. Checklist

**Mobile app**

- [ ] Every `sender_type: "system"` message shows as an Automated message: live, in history and in the chat list (`last_message_sender_id == "system"`).
- [ ] An unknown `metadata.type` still shows as an Automated message.
- [ ] `metadata` is read whether it arrives as an object or a JSON string.
- [ ] Every `send_message` from the user carries `country_code` (`id_ID`, `en_US`, `zh_CN` or `zh_HK`), file messages included.
- [ ] After a language change, the next automated message is in the new language.
- [ ] After `chat_closed` (`auto_no_reply`), "Ticket #… is closed" shows, and the input stays enabled.
- [ ] A push titled "Customer Support" opens the Customer Support conversation.

**CRM**

- [ ] Every `sender_type: "system"` message shows as an automated message, in the conversation and in list rows.
- [ ] A chat answered only by the off-hours reply is still in Waiting.

## Reference

- App, full contract: `docs/integration-guide-app.md`, section 9 (tickets, new ticket, support thread).
- CRM, full contract: `docs/integration-guide-crm.md`, section 9.
- Settings and SQL: `deploy/DATABASE.md` (`list_chat_config`), `deploy/DEPLOYMENT.md` (files 13, 14 and 15).
