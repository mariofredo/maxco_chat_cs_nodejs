# Maxco Chat CS — Filling in the `.env` file

The application and `docker compose` read all their settings from one file, `.env`, in this
folder. The package ships `.env.example` with the right names and safe defaults; you copy it and
fill in the values that belong to your server.

> **Order matters.** Fill in `.env` **before** you start the container. The values are read when
> the container is created, not while it runs. After any later change, run `docker compose up -d`
> again (not `docker compose restart`, which keeps the old values).

---

## 1. What you need before you start

| Item | Needed for | Where it comes from |
|---|---|---|
| MySQL 8.0 database `maxco_chat_im`, a user for it, host and port | always | Your database server (create the tables with the `sql/` files, see `DEPLOYMENT.md` §5) |
| An **API key** | always (strongly recommended) | You generate it (§4.3) |
| An **admin key** | saving the Customer Support hours from the CRM | You generate it, or use the value the CRM team already holds (§4.4) |
| The **web addresses** of the CRM and any other web app | limiting which websites may call the API (optional) | The CRM team (§4.5) |
| Firebase **service account** JSON file | push notifications to the mobile app only | Firebase console of the project the mobile app uses (§4.7) |

---

## 2. Create the file

```bash
cd <this folder>          # the folder with docker-compose.yml
cp .env.example .env
chmod 600 .env            # only you can read it
```

`./install.sh` does the copy for you on its first run and then stops, so you can fill the file in
and run it again.

Rules for the file:

- One `NAME=value` per line, **no spaces around `=`**, no trailing spaces.
- Lines that start with `#` are comments.
- Keep every value on a single line.
- Passwords: avoid `$`, quotes and a `#` after a space. If the password has a `$`, or a `#` after
  a space, wrap the whole value in **single quotes**: `MYSQLPASSWORD='pa$word'`. Without the
  quotes, `$word` is read as a variable and silently dropped, and a `#` after a space starts a
  comment. A password that itself contains a single quote cannot be wrapped; choose another one.
- If you edit the file on Windows, save it with LF line endings.

---

## 3. All variables at a glance

| Variable | Required | Default in `.env.example` | What to put |
|---|---|---|---|
| `MYSQLHOST` | yes | `host.docker.internal` | Where MySQL is (§4.1) |
| `MYSQLPORT` | yes | `3306` | MySQL port |
| `MYSQLUSER` | yes | `maxco_chat` | Database user |
| `MYSQLPASSWORD` | yes | `your_password_here` | **Replace it** with that user's password |
| `MYSQLDATABASE` | yes | `maxco_chat_im` | Database name |
| `PORT` | no | `3000` | Port inside the container; leave as is |
| `APP_PORT` | no | `3000` | Port opened on this server (§4.2) |
| `APP_IMAGE` | no | `maxco-chat-cs:1.1.7` | Must match the image you load (§4.2) |
| `CHAT_API_KEY` | strongly recommended | empty | 64-character random key (§4.3) |
| `CHAT_ADMIN_API_KEY` | for saving CS hours | empty | 64-character random key (§4.4) |
| `CORS_ALLOWED_ORIGINS` | no | empty | Websites allowed to call the API from a browser (§4.5); empty = all |
| `PRESENCE_GRACE_SECONDS` | no | `10` | Seconds before a dropped connection shows offline |
| `TZ` | no | `Asia/Jakarta` | Container timezone, for log times only |
| `FCM_PUSH_ENABLED` | no | `false` | `true` to enable push notifications (§4.7) |
| `FIREBASE_SERVICE_ACCOUNT_JSON_BASE64` | for push | empty | Base64 of the service account JSON (§4.7, option 1) |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | for push | empty | Raw JSON on one line (option 2) |
| `FIREBASE_SERVICE_ACCOUNT_FILE` | for push | empty | Path inside the container (option 3) |
| `FIREBASE_PROJECT_ID` | no | empty | Only if the project id is not in the service account file |

The first five variables are the only ones that **must** be changed for the app to start. The two
keys decide who can use the server and are described next.

---

## 4. Filling in each part

### 4.1 Database

```
MYSQLHOST=host.docker.internal
MYSQLPORT=3306
MYSQLUSER=maxco_chat
MYSQLPASSWORD=<the password of that user>
MYSQLDATABASE=maxco_chat_im
```

- **MySQL on the same server as Docker:** keep `MYSQLHOST=host.docker.internal` (the compose file
  already maps it to the host).
- **MySQL on another server:** put its IP address or DNS name in `MYSQLHOST`.
- **MySQL started by this package** (`./install.sh --with-db`): the compose file sets
  `MYSQLHOST=db` for you. `MYSQLUSER` cannot be `root` in this mode.
- The database name must be the one the `sql/` files were run on.
- The user needs read and write rights on that database. To run the `sql/` files with
  `run-sql.sh` (which uses the same `.env`), it also needs the rights to create and alter tables.

Check the credentials before you start the app. This connects with the values from `.env`,
prints the MySQL server version, and changes nothing:

```bash
DRY_RUN=1 ./run-sql.sh sql/15_dbchanges_202612111000.sql
```

### 4.2 Ports and image

- `APP_PORT` is the port the CRM and the mobile app use to reach the server. Change it only when
  3000 is already taken.
- `APP_IMAGE` must be the tag of the image you loaded. If it points to an older tag, compose runs
  the old version and the container still looks healthy. List what is loaded:

  ```bash
  docker images maxco-chat-cs
  ```

  For this package the tag is `maxco-chat-cs:1.1.7`.

### 4.3 API key (`CHAT_API_KEY`)

The key every client must send: the CRM and the mobile app send it in the `X-API-Key` header, and
Socket.IO clients send it as `auth: { api_key: "..." }`. When it is empty, **every endpoint is
open to anyone who can reach the server**.

Generate one and put it in `.env`:

```bash
openssl rand -hex 32
```

```
CHAT_API_KEY=<the 64 characters printed above>
```

Give the **same value** to the CRM and to the mobile app configuration. When you set the key for
the first time, set it on the server and in the clients together; a client without the key gets
`401` (or `connect_error` on Socket.IO).

### 4.4 Admin key (`CHAT_ADMIN_API_KEY`)

A second key that only allows saving the Customer Support hours from the CRM
(`PUT /api/chats/crm/cs-hours`). That call needs **both** headers: `X-API-Key` and `X-Admin-Key`.

```bash
openssl rand -hex 32
```

```
CHAT_ADMIN_API_KEY=<a different 64-character value>
```

- The value the CRM backend sends in `X-Admin-Key` must be **exactly** the value in this file. If
  the CRM team already holds a value, put that value here instead of generating a new one.
- Keep it on the CRM **server** only. Never put it in the mobile app, a web page, a repository or a log.
- Left empty, saving the hours is refused with `403`. Reading the hours is not affected.
- Use a different key for each environment (preprod and production).

### 4.5 Allowed websites (`CORS_ALLOWED_ORIGINS`)

Which websites may call the server from a browser: the CRM web app, or any other web page.

```
CORS_ALLOWED_ORIGINS=https://crm.example.com,https://crm-preprod.example.com
```

- One entry per website, comma-separated, each written as `scheme://host[:port]` with no path.
  Spaces around the commas are ignored. The port is part of the origin: `https://crm.example.com:8443`
  is a different entry from `https://crm.example.com`.
- Take the address from the browser's address bar when the CRM is open, and keep only the part up
  to the host (and port).
- **Empty = every website is allowed** (the default).
- It covers the REST API and Socket.IO. The mobile app and server-to-server calls (the CRM backend)
  send no `Origin` header and are not affected.
- It does not replace `CHAT_API_KEY`. It stops other websites' pages from using the API through a
  visitor's browser; the key still decides who may use the data.
- A page opened from a local file (such as `test.html`) has the origin `null`. Add `null` to the
  list only while testing.
- When the list is set, the startup log shows `[cors] allowed origins: ...` and warns about entries
  that can never match.

### 4.6 Presence and timezone

`PRESENCE_GRACE_SECONDS=10` and `TZ=Asia/Jakarta` suit most installations. Change them only when
you have a reason; API times are always UTC regardless of `TZ`.

### 4.7 Push notifications (optional)

Skip this part if the mobile app does not use push. With `FCM_PUSH_ENABLED=false` (the default)
the service never contacts Firebase.

1. In the Firebase console, open the **same project the mobile app uses**:
   *Project settings → Service accounts → Generate new private key*. This downloads a JSON file.
2. Turn the file into one line of base64:

   ```bash
   # Linux / macOS
   base64 -i service-account.json | tr -d '\n'

   # Git Bash on Windows: quote the path and use forward slashes
   base64 -w0 "/c/Users/<you>/Downloads/service-account.json"
   ```

3. Fill in `.env`:

   ```
   FCM_PUSH_ENABLED=true
   FIREBASE_SERVICE_ACCOUNT_JSON_BASE64=<the single line printed above>
   ```

Use **only one** of the three credential options. If more than one is filled in, the order is:
`FIREBASE_SERVICE_ACCOUNT_JSON`, then `..._JSON_BASE64`, then `..._FILE`.

- **Option 2:** `FIREBASE_SERVICE_ACCOUNT_JSON` holds the raw JSON on one line.
- **Option 3:** `FIREBASE_SERVICE_ACCOUNT_FILE=/app/firebase-service-account.json`; put the file in
  this folder and uncomment the volume line in `docker-compose.yml`.

The service account file is a private key. Keep it out of repositories and chats, and delete the
downloaded copy once it is in `.env`. More detail and troubleshooting: `DEPLOYMENT.md` §13.

---

## 5. Apply and verify

1. `.env` is complete.
2. The database is ready (`sql/` files, `DEPLOYMENT.md` §5).
3. Start: `./install.sh` (loads the image and starts the app) or `docker compose up -d`.
4. Check:

   ```bash
   docker compose ps                      # app is "healthy"
   docker compose logs --tail 20 app      # "Listening on <port>", no errors
   curl -s http://127.0.0.1:<APP_PORT>/healthz        # {"ok":true}

   # with CHAT_API_KEY set: 401 without the key, 200 with it
   curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:<APP_PORT>/api/chats/crm/config
   curl -s -o /dev/null -w "%{http_code}\n" -H "X-API-Key: <CHAT_API_KEY>" http://127.0.0.1:<APP_PORT>/api/chats/crm/config

   # the full check
   CHAT_API_KEY=<CHAT_API_KEY> ./check-endpoints.sh http://127.0.0.1:<APP_PORT>
   ```

To change a value later: edit `.env`, then `docker compose up -d`.

---

## 6. When something does not work

| Symptom | Likely cause |
|---|---|
| The log shows a MySQL error such as `ECONNREFUSED` or `Access denied for user` | One of `MYSQLHOST`, `MYSQLPORT`, `MYSQLUSER`, `MYSQLPASSWORD`, `MYSQLDATABASE` is wrong (run the `DRY_RUN` check in §4.1) |
| The CRM or the mobile app gets `401` | `CHAT_API_KEY` on the server and in the client are not the same value |
| Saving the CS hours returns `403` "Saving the CS hours is disabled: CHAT_ADMIN_API_KEY is not set on the server." | `CHAT_ADMIN_API_KEY` is empty in `.env` (or was set but the container was not recreated) |
| Saving the CS hours returns `401` "Admin key is missing or not valid. Send it in the X-Admin-Key header." | The CRM backend sends a different value, or no `X-Admin-Key` header |
| A web page gets a CORS error in the browser, or its Socket.IO connection is refused | The page's origin is not in `CORS_ALLOWED_ORIGINS` (§4.5): it must be exactly `scheme://host[:port]`, no path |
| A change in `.env` has no effect | The container was not recreated: run `docker compose up -d` (not `restart`) |
| The old version is running | `APP_IMAGE` does not match the loaded image (§4.2) |
| A password with `$` or `#` does not work | Wrap the value in single quotes (§2) |
| Log shows `FCM: not configured ... push skipped` | `FCM_PUSH_ENABLED` is not `true`, or no Firebase credential is filled in |
| Log shows `FCM: firebase-admin init failed` | The service account JSON is truncated, or it belongs to another Firebase project than the mobile app |

---

## 7. Keeping the keys safe

- `.env` holds live secrets: never commit it, e-mail it, or paste it into a ticket or chat.
- Send the keys to the CRM team and the app team through a secret channel, one by one.
- To rotate a key: change it in `.env`, run `docker compose up -d`, then change it on the other
  side. Requests fail with `401` between the two steps, so do both at the same time.
