// The CRM reads the weekly Customer Support hours with GET /api/chats/crm/config
// and saves them with PUT /api/chats/crm/cs-hours, which needs the admin key on
// top of the shared API key. The routes are mounted the way src/app.ts does
// and called over HTTP. Only the ten hours rows of list_chat_config are
// touched: saved before, put back after. The key variables are set per case and
// put back after, so the test does not depend on what .env.local holds.
import { after, before, beforeEach, describe, mock, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import type { RowDataPacket } from "mysql2";
import { pool } from "../src/config/db.js";
import { requireApiKey } from "../src/middleware/apiKey.js";
import chatRoutes from "../src/routes/chatRoutes.js";
import { CS_HOURS_KEYS, LEGACY_HOURS_KEYS } from "../src/utils/csSchedule.js";
import { hasDb, snapshotConfig } from "./helpers.js";

after(() => pool.end());

const ALL_KEYS = [...CS_HOURS_KEYS, ...LEGACY_HOURS_KEYS];
const ADMIN_KEY = "secret";

// What the rows hold before each case: every day differs from the week the
// tests save, so "unchanged" and "all seven written" both show.
const BASELINE = ["closed", "10:00-16:00", "10:00-16:00", "10:00-16:00", "10:00-16:00", "10:00-16:00", "10:00-12:00"];

type Day = { day: number; open: string | null; close: string | null };
const day = (n: number, open: string | null, close: string | null): Day => ({ day: n, open, close });

// Monday to Friday 08:00-23:00, Saturday 09:00-13:00, Sunday closed.
const VALID_WEEK: Day[] = [
  day(1, "08:00", "23:00"),
  day(2, "08:00", "23:00"),
  day(3, "08:00", "23:00"),
  day(4, "08:00", "23:00"),
  day(5, "08:00", "23:00"),
  day(6, "09:00", "13:00"),
  day(7, null, null),
];
const VALID_ROWS = ["08:00-23:00", "08:00-23:00", "08:00-23:00", "08:00-23:00", "08:00-23:00", "09:00-13:00", "closed"];

function withDay(week: Day[], replacement: Day): Day[] {
  return week.map((entry) => (entry.day === replacement.day ? replacement : entry));
}

const INVALID_BODIES: [string, unknown][] = [
  ["no csHours", {}],
  ["six entries", { csHours: VALID_WEEK.slice(0, 6) }],
  ["a duplicate day", { csHours: VALID_WEEK.map((e) => (e.day === 7 ? day(3, "08:00", "23:00") : e)) }],
  ["open equal to close", { csHours: withDay(VALID_WEEK, day(2, "10:00", "10:00")) }],
  ["one-sided null", { csHours: withDay(VALID_WEEK, day(4, "08:00", null)) }],
  ["all days closed", { csHours: VALID_WEEK.map((e) => day(e.day, null, null)) }],
  ['a time of "24:00"', { csHours: withDay(VALID_WEEK, day(5, "08:00", "24:00")) }],
];

function setEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

async function setRows(values: string[]): Promise<void> {
  for (const [index, value] of values.entries()) {
    await pool.query(
      `INSERT INTO list_chat_config (config_key, config_value) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE config_value = VALUES(config_value)`,
      [CS_HOURS_KEYS[index], value],
    );
  }
}

/** The stored value of cs_hours_1 ... cs_hours_7; undefined for a row that does not exist. */
async function storedWeek(): Promise<(string | undefined)[]> {
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT config_key, config_value FROM list_chat_config WHERE config_key IN (?)",
    [CS_HOURS_KEYS],
  );
  const byKey = new Map(rows.map((row) => [row.config_key as string, row.config_value as string]));
  return CS_HOURS_KEYS.map((key) => byKey.get(key));
}

describe("CS hours over HTTP", { skip: !hasDb && "MYSQLDATABASE not set" }, () => {
  const originalEnv = {
    CHAT_API_KEY: process.env.CHAT_API_KEY,
    CHAT_ADMIN_API_KEY: process.env.CHAT_ADMIN_API_KEY,
  };
  let restoreRows: (() => Promise<void>) | undefined;
  let server: http.Server | undefined;
  let baseUrl = "";
  let restoreConsole: (() => void) | undefined;
  const warnings: string[] = [];

  before(async () => {
    // The controllers print a line per request and the shared key check warns once
    // when no key is set; keep the test output clean.
    const log = mock.method(console, "log", () => {});
    const warn = mock.method(console, "warn", (...args: unknown[]) => {
      warnings.push(String(args[0]));
    });
    restoreConsole = () => {
      log.mock.restore();
      warn.mock.restore();
    };
    restoreRows = await snapshotConfig(ALL_KEYS);

    const app = express();
    app.use(express.json());
    app.use("/api/chats", requireApiKey, chatRoutes);
    server = http.createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    setEnv("CHAT_API_KEY", originalEnv.CHAT_API_KEY);
    setEnv("CHAT_ADMIN_API_KEY", originalEnv.CHAT_ADMIN_API_KEY);
    restoreConsole?.();
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server!.close(resolve));
    }
    await restoreRows?.();
  });

  beforeEach(async () => {
    // Every case starts with no shared key, the admin key set, and the baseline week stored.
    setEnv("CHAT_API_KEY", undefined);
    setEnv("CHAT_ADMIN_API_KEY", ADMIN_KEY);
    await setRows(BASELINE);
  });

  async function call(method: "GET" | "PUT", path: string, options: { headers?: Record<string, string>; body?: unknown } = {}) {
    const headers: Record<string, string> = { ...options.headers };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    // A route that does not exist answers HTML; keep that as text so the status shows in the failure.
    const text = await response.text();
    let body: any = text;
    try {
      body = JSON.parse(text);
    } catch {}
    return { status: response.status, body };
  }

  const getConfig = (headers?: Record<string, string>) => call("GET", "/api/chats/crm/config", { headers });
  const putHours = (body?: unknown, headers: Record<string, string> = { "x-admin-key": ADMIN_KEY }) =>
    call("PUT", "/api/chats/crm/cs-hours", { headers, body });

  test("GET config returns the week as seven { day, open, close } and still maxWaitingMinutes", async () => {
    const { status, body } = await getConfig();
    assert.equal(status, 200);
    assert.equal(body.success, true);
    assert.equal(typeof body.data.maxWaitingMinutes, "number");
    assert.deepEqual(body.data.csHours, [
      day(1, null, null),
      day(2, "10:00", "16:00"),
      day(3, "10:00", "16:00"),
      day(4, "10:00", "16:00"),
      day(5, "10:00", "16:00"),
      day(6, "10:00", "16:00"),
      day(7, "10:00", "12:00"),
    ]);
  });

  test("GET config answers csHours: null when the stored week is unreadable", async () => {
    await pool.query("DELETE FROM list_chat_config WHERE config_key = 'cs_hours_7'");
    const { status, body } = await getConfig();
    assert.equal(status, 200);
    assert.equal(body.data.csHours, null);
    assert.equal(typeof body.data.maxWaitingMinutes, "number");
    assert.equal(warnings.filter((text) => text.includes("hours cannot be read")).length, 1);
  });

  test("PUT without X-Admin-Key is 401 and no row changes", async () => {
    const { status, body } = await putHours({ csHours: VALID_WEEK }, {});
    assert.equal(status, 401);
    assert.equal(body.error, "Unauthorized");
    assert.deepEqual(await storedWeek(), BASELINE);
  });

  test("PUT with a wrong X-Admin-Key is 401 and no row changes, and the key is not echoed", async () => {
    const { status, body } = await putHours({ csHours: VALID_WEEK }, { "x-admin-key": "secreu" });
    assert.equal(status, 401);
    assert.ok(!JSON.stringify(body).includes("secre"));
    assert.deepEqual(await storedWeek(), BASELINE);
  });

  test("PUT with the shared X-API-Key only is refused: the shared key is not the admin key", async () => {
    setEnv("CHAT_API_KEY", "shared-key");
    const shared = { "x-api-key": "shared-key" };

    const withoutAdminKey = await putHours({ csHours: VALID_WEEK }, shared);
    assert.equal(withoutAdminKey.status, 401);
    assert.deepEqual(await storedWeek(), BASELINE);

    // The shared key sent as the admin key does not pass either.
    const sharedAsAdmin = await putHours({ csHours: VALID_WEEK }, { ...shared, "x-admin-key": "shared-key" });
    assert.equal(sharedAsAdmin.status, 401);
    assert.deepEqual(await storedWeek(), BASELINE);

    // Without the admin key on the server it is a 403, shared key or not.
    setEnv("CHAT_ADMIN_API_KEY", undefined);
    const adminKeyOff = await putHours({ csHours: VALID_WEEK }, shared);
    assert.equal(adminKeyOff.status, 403);
    assert.deepEqual(await storedWeek(), BASELINE);
  });

  test("the shared key check runs first: a right admin key without the shared key is 401, no row changes", async () => {
    setEnv("CHAT_API_KEY", "shared-key");
    const missing = await putHours({ csHours: VALID_WEEK });
    assert.equal(missing.status, 401);
    assert.equal(missing.body.message.includes("X-API-Key"), true);
    const wrong = await putHours({ csHours: VALID_WEEK }, { "x-api-key": "nope", "x-admin-key": ADMIN_KEY });
    assert.equal(wrong.status, 401);
    assert.deepEqual(await storedWeek(), BASELINE);
  });

  test("with both keys right the save works, behind the shared key", async () => {
    setEnv("CHAT_API_KEY", "shared-key");
    const { status, body } = await putHours({ csHours: VALID_WEEK }, { "x-api-key": "shared-key", "x-admin-key": ADMIN_KEY });
    assert.equal(status, 200);
    assert.deepEqual(body, { success: true, data: { csHours: VALID_WEEK } });
    assert.deepEqual(await storedWeek(), VALID_ROWS);
  });

  test("PUT when CHAT_ADMIN_API_KEY is not set on the server is 403 and no row changes", async () => {
    for (const serverKey of [undefined, "", "  "]) {
      setEnv("CHAT_ADMIN_API_KEY", serverKey);
      for (const headers of [{ "x-admin-key": ADMIN_KEY }, { "x-admin-key": "" }, {}]) {
        const { status, body } = await putHours({ csHours: VALID_WEEK }, headers);
        assert.equal(status, 403, `server key ${JSON.stringify(serverKey)}, headers ${JSON.stringify(headers)}`);
        assert.equal(body.error, "Forbidden");
        assert.deepEqual(await storedWeek(), BASELINE);
      }
    }
  });

  test("PUT with the right key and a valid week saves it, answers it, and GET returns it", async () => {
    const put = await putHours({ csHours: VALID_WEEK });
    assert.equal(put.status, 200);
    assert.deepEqual(put.body, { success: true, data: { csHours: VALID_WEEK } });
    assert.deepEqual(await storedWeek(), VALID_ROWS);

    const get = await getConfig();
    assert.deepEqual(get.body.data.csHours, VALID_WEEK);
  });

  test("PUT answers the stored week, whatever the order of the entries", async () => {
    const put = await putHours({ csHours: [...VALID_WEEK].reverse() });
    assert.equal(put.status, 200);
    assert.deepEqual(put.body.data.csHours, VALID_WEEK);
    assert.deepEqual(await storedWeek(), VALID_ROWS);
  });

  for (const [name, body] of INVALID_BODIES) {
    test(`PUT with ${name} is 400 with a message and no row changes`, async () => {
      const { status, body: answer } = await putHours(body);
      assert.equal(status, 400);
      assert.equal(answer.success, false);
      assert.equal(typeof answer.message, "string");
      assert.ok(answer.message.length > 0);
      assert.deepEqual(await storedWeek(), BASELINE);
    });
  }

  test("PUT with no body at all is 400 and no row changes", async () => {
    const { status, body } = await putHours(undefined);
    assert.equal(status, 400);
    assert.equal(body.success, false);
    assert.deepEqual(await storedWeek(), BASELINE);
  });

  test("a database error on save is 500 with a generic message", async (t) => {
    const error = t.mock.method(console, "error", () => {});
    t.mock.method(pool, "getConnection", async () => {
      throw new Error("connection lost");
    });
    const { status, body } = await putHours({ csHours: VALID_WEEK });
    assert.equal(status, 500);
    assert.deepEqual(body, { success: false, message: "Internal server error" });
    assert.equal(error.mock.callCount(), 1);
  });
});
