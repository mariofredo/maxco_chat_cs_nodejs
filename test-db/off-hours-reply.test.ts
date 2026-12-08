// Only looks at the chats it creates. The off-hours settings it changes are
// saved before and put back after. The reply per country code: see
// reply-language.test.ts.
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { RowDataPacket } from "mysql2";
import { pool } from "../src/config/db.js";
import { setIO } from "../src/sockets/io.js";
import {
  type OffHoursSettings,
  type OffHoursTrigger,
  readOffHoursSettings,
  sendOffHoursReply,
} from "../src/services/offHoursService.js";
import { DEFAULT_OFF_HOURS_MESSAGE, parseCsHours } from "../src/utils/offHours.js";
import { cleanupTestChats, fakeIO, getMessages, hasDb, insertChat, runSqlFile } from "./helpers.js";

after(() => pool.end());

const { io, emitted } = fakeIO();
setIO(io);

const KEYS = [
  "off_hours_reply_enabled",
  "cs_open_time",
  "cs_close_time",
  "cs_open_days",
  "off_hours_reply_message",
  "off_hours_reply_message_en_us",
];

/**
 * CS open for one minute a day, about twelve hours away from now: closed now,
 * and the closed period started less than a day ago, whenever the suite runs.
 */
function closedNow(): OffHoursSettings {
  const wibMinute = Math.floor(Date.now() / 60000 + 7 * 60) % 1440;
  const openMinutes = (wibMinute + 720) % 1439;
  return {
    hours: { openMinutes, closeMinutes: openMinutes + 1, openDays: [1, 2, 3, 4, 5, 6, 7] },
    messages: { default: "test off hours" },
  };
}

const userOf = (tag: string) => `test-awc-${tag}`;

function trigger(id: number, tag: string, extra: Partial<OffHoursTrigger> = {}): OffHoursTrigger {
  return {
    chat_id: id,
    sender_type: "user",
    previous_chat_id: null,
    chat_data: { user_id: userOf(tag), category_id: 1 },
    ...extra,
  };
}

const offHoursMessages = async (id: number) =>
  (await getMessages(id)).filter(
    (m) => m.sender_type === "system" && (m.metadata as { type?: string } | null)?.type === "off_hours",
  );

async function setConfig(values: Record<string, string>): Promise<void> {
  for (const [key, value] of Object.entries(values)) {
    await pool.query("UPDATE list_chat_config SET config_value = ? WHERE config_key = ?", [value, key]);
  }
}

describe("automatic reply outside CS hours", { skip: !hasDb && "MYSQLDATABASE not set" }, () => {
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
  });
  after(async () => {
    await setConfig(saved);
    await cleanupTestChats();
  });
  beforeEach(() => {
    emitted.length = 0;
  });

  test("stores the reply and emits it", async () => {
    const id = await insertChat({ tag: "oh-store" });

    assert.equal(await sendOffHoursReply(trigger(id, "oh-store"), { settings: closedNow() }), true);

    const last = (await getMessages(id)).at(-1)!;
    assert.deepEqual(
      { t: last.sender_type, s: last.sender_id, n: last.sender_name, m: last.message, meta: last.metadata },
      { t: "system", s: "system", n: "Maxco Customer Support", m: "test off hours", meta: { type: "off_hours" } },
    );
    assert.deepEqual(
      emitted.map((e) => [e.rooms, e.event]),
      [[[`chat_${id}`], "new_message"]],
    );
    assert.equal(emitted[0]!.payload.sender_type, "system");
    assert.equal(emitted[0]!.payload.chat_id, id);
    assert.equal(emitted[0]!.payload.id, last.id);
    assert.deepEqual(emitted[0]!.payload.metadata, { type: "off_hours" });
  });

  test("second message in the same period gets no reply", async () => {
    const id = await insertChat({ tag: "oh-twice" });
    const settings = closedNow();
    assert.equal(await sendOffHoursReply(trigger(id, "oh-twice"), { settings }), true);
    assert.equal(await sendOffHoursReply(trigger(id, "oh-twice"), { settings }), false);
    assert.equal((await offHoursMessages(id)).length, 1);
  });

  test("a reply from an earlier period does not count", async () => {
    const id = await insertChat({ tag: "oh-earlier", minutesAgo: 2000 });
    await pool.query(
      `INSERT INTO list_messages
         (chat_id, sender_type, sender_id, sender_name, message, content_type, metadata, created_at)
       VALUES (?, 'system', 'system', 'Maxco Customer Support', 'old', 1, JSON_OBJECT('type', 'off_hours'),
               NOW() - INTERVAL 1500 MINUTE)`,
      [id],
    );
    assert.equal(await sendOffHoursReply(trigger(id, "oh-earlier"), { settings: closedNow() }), true);
    assert.equal((await offHoursMessages(id)).length, 2);
  });

  test("two calls at once store one reply", async () => {
    const id = await insertChat({ tag: "oh-race" });
    const settings = closedNow();
    const results = await Promise.all([
      sendOffHoursReply(trigger(id, "oh-race"), { settings }),
      sendOffHoursReply(trigger(id, "oh-race"), { settings }),
    ]);
    assert.deepEqual([...results].sort(), [false, true]);
    assert.equal((await offHoursMessages(id)).length, 1);
  });

  test("reply follows a message moved to a new ticket", async () => {
    const old = await insertChat({ tag: "oh-moved-old", userId: userOf("oh-moved"), status: "closed", closedMinutesAgo: 5 });
    const id = await insertChat({ tag: "oh-moved", status: "pending" });

    assert.equal(
      await sendOffHoursReply(trigger(id, "oh-moved", { previous_chat_id: old }), { settings: closedNow() }),
      true,
    );

    assert.deepEqual(
      emitted.map((e) => [e.rooms, e.event]),
      [[[`chat_${id}`, `user_${userOf("oh-moved")}`], "new_message"]],
    );
    assert.equal((await offHoursMessages(id)).length, 1);
    assert.equal((await offHoursMessages(old)).length, 0);
  });

  test("only customer messages in Customer Support chats", async () => {
    const settings = closedNow();
    const promo = await insertChat({ tag: "oh-promo", categoryId: 2, status: "active" });
    const sales = await insertChat({ tag: "oh-sales", categoryId: 3, status: "active" });
    const cs = await insertChat({ tag: "oh-admin" });

    const promoTrigger = trigger(promo, "oh-promo", { chat_data: { user_id: userOf("oh-promo"), category_id: 2 } });
    const salesTrigger = trigger(sales, "oh-sales", { chat_data: { user_id: userOf("oh-sales"), category_id: 3 } });
    assert.equal(await sendOffHoursReply(promoTrigger, { settings }), false);
    assert.equal(await sendOffHoursReply(salesTrigger, { settings }), false);
    assert.equal(await sendOffHoursReply(trigger(cs, "oh-admin", { sender_type: "admin" }), { settings }), false);
    assert.equal(await sendOffHoursReply(trigger(cs, "oh-admin", { chat_data: null }), { settings }), false);

    for (const id of [promo, sales, cs]) assert.equal((await getMessages(id)).length, 0);
    assert.equal(emitted.length, 0);
  });

  test("no reply while CS is open or the feature is off", async () => {
    const id = await insertChat({ tag: "oh-open" });
    const shipped = parseCsHours({ open: "08:00", close: "23:00", days: "1,2,3,4,5" })!;
    const mondayNoon = new Date("2026-12-07T12:00:00+07:00");

    assert.equal(
      await sendOffHoursReply(trigger(id, "oh-open"), { now: mondayNoon, settings: { hours: shipped, messages: { default: "x" } } }),
      false,
    );
    assert.equal(await sendOffHoursReply(trigger(id, "oh-open"), { settings: null }), false);
    assert.equal((await getMessages(id)).length, 0);
  });

  test("readOffHoursSettings follows the config rows", async () => {
    await setConfig({
      off_hours_reply_enabled: "0",
      cs_open_time: "08:00",
      cs_close_time: "23:00",
      cs_open_days: "1,2,3,4,5",
      off_hours_reply_message: DEFAULT_OFF_HOURS_MESSAGE,
    });
    assert.equal(await readOffHoursSettings(), null);

    await setConfig({ off_hours_reply_enabled: "1" });
    const settings = await readOffHoursSettings();
    assert.deepEqual(settings?.hours, { openMinutes: 480, closeMinutes: 1380, openDays: [1, 2, 3, 4, 5] });
    assert.equal(settings?.messages.id_ID, DEFAULT_OFF_HOURS_MESSAGE);
  });

  test("blank English and Indonesian messages turn the feature off", async (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    await setConfig({
      off_hours_reply_enabled: "1",
      cs_open_time: "08:00",
      cs_close_time: "23:00",
      cs_open_days: "1,2,3,4,5",
      off_hours_reply_message: "  ",
      off_hours_reply_message_en_us: "",
    });
    assert.equal(await readOffHoursSettings(), null);
    assert.equal(warn.mock.callCount(), 1);
  });

  test("invalid hours turn the feature off", async (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    await setConfig({
      off_hours_reply_enabled: "1",
      cs_open_time: "23:00",
      cs_close_time: "08:00",
      cs_open_days: "1,2,3,4,5",
      off_hours_reply_message: DEFAULT_OFF_HOURS_MESSAGE,
    });
    assert.equal(await readOffHoursSettings(), null);
    assert.equal(warn.mock.callCount(), 1);
  });
});
