// Drives the real send_message handler: a customer message outside CS hours
// gets the automatic reply, in the language of the country code it
// carries. The off-hours settings it changes are saved before and put back after.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { RowDataPacket } from "mysql2";
import type { Socket } from "socket.io";
import { pool } from "../src/config/db.js";
import { setIO } from "../src/sockets/io.js";
import { registerChatSocket } from "../src/sockets/chatSocket.js";
import { cleanupTestChats, fakeIO, getMessages, hasDb, insertChat, runSqlFile } from "./helpers.js";

after(() => pool.end());

const { io } = fakeIO();
setIO(io);

const handlers: Record<string, (data: unknown) => Promise<void>> = {};
const socket = {
  id: "test-off-hours-wiring",
  on: (event: string, fn: (data: unknown) => Promise<void>) => {
    handlers[event] = fn;
  },
  join: () => undefined,
  emit: () => true,
} as unknown as Socket;
registerChatSocket(io, socket);

const KEYS = [
  "off_hours_reply_enabled",
  "cs_open_time",
  "cs_close_time",
  "cs_open_days",
  "off_hours_reply_message",
  "off_hours_reply_message_en_us",
];

const offHoursCount = async (id: number) =>
  (await getMessages(id)).filter((m) => (m.metadata as { type?: string } | null)?.type === "off_hours").length;

async function waitFor(check: () => Promise<boolean>, ms = 3000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return check();
}

describe("send_message triggers the off-hours reply", { skip: !hasDb && "MYSQLDATABASE not set" }, () => {
  let saved: Record<string, string> = {};

  before(async () => {
    await cleanupTestChats();
    await runSqlFile("deploy/sql/13_dbchanges_202612071000.sql");
    await runSqlFile("deploy/sql/14_dbchanges_202612081000.sql");
    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT config_key, config_value FROM list_chat_config WHERE config_key IN (?)",
      [KEYS],
    );
    saved = Object.fromEntries(rows.map((r) => [r.config_key, r.config_value]));
    // Open only tomorrow (WIB): closed all of today.
    const todayWib = new Date(Date.now() + 7 * 60 * 60 * 1000).getUTCDay() || 7;
    const values: Record<string, string> = {
      off_hours_reply_enabled: "1",
      cs_open_time: "08:00",
      cs_close_time: "23:00",
      cs_open_days: String((todayWib % 7) + 1),
      off_hours_reply_message: "test off hours wiring",
      off_hours_reply_message_en_us: "test off hours wiring en",
    };
    for (const [key, value] of Object.entries(values)) {
      await pool.query("UPDATE list_chat_config SET config_value = ? WHERE config_key = ?", [value, key]);
    }
  });
  after(async () => {
    for (const [key, value] of Object.entries(saved)) {
      await pool.query("UPDATE list_chat_config SET config_value = ? WHERE config_key = ?", [value, key]);
    }
    await cleanupTestChats();
  });

  test("every customer message gets the reply in its language", async (t) => {
    t.mock.method(console, "log", () => {});
    const id = await insertChat({ tag: "ohw", status: "active" });
    const send = (message: string) =>
      handlers.send_message!({
        chat_id: id,
        sender_id: "test-awc-ohw",
        sender_type: "user",
        sender_name: "Test ohw",
        content_type: 1,
        message,
        country_code: "id_ID",
      });

    await send("halo");
    assert.ok(await waitFor(async () => (await offHoursCount(id)) === 1), "reply stored after the first message");

    await send("halo lagi");
    assert.ok(await waitFor(async () => (await offHoursCount(id)) === 2), "second message gets its own reply");

    const messages = await getMessages(id);
    assert.deepEqual(
      messages.map((m) => [m.sender_type, m.message]),
      [
        ["user", "halo"],
        ["system", "test off hours wiring"],
        ["user", "halo lagi"],
        ["system", "test off hours wiring"],
      ],
    );
  });

  test("a message without a country code gets the English reply", async (t) => {
    t.mock.method(console, "log", () => {});
    const id = await insertChat({ tag: "ohw-en", status: "active" });
    await handlers.send_message!({
      chat_id: id,
      sender_id: "test-awc-ohw-en",
      sender_type: "user",
      sender_name: "Test ohw-en",
      content_type: 1,
      message: "hello",
    });
    assert.ok(await waitFor(async () => (await offHoursCount(id)) === 1), "reply stored");
    assert.equal((await getMessages(id)).at(-1)!.message, "test off hours wiring en");
  });
});
