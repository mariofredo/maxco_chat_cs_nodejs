// Only looks at the chats it creates. The off-hours settings it changes (the
// reply texts and the hours rows, old and weekly) are saved before and put back
// after. The reply per country code: see reply-language.test.ts.
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { pool } from "../src/config/db.js";
import { setIO } from "../src/sockets/io.js";
import {
  type OffHoursSettings,
  type OffHoursTrigger,
  readOffHoursSettings,
  sendOffHoursReply,
} from "../src/services/offHoursService.js";
import { CS_HOURS_KEYS } from "../src/utils/csSchedule.js";
import { DEFAULT_OFF_HOURS_MESSAGE } from "../src/utils/offHours.js";
import { cleanupTestChats, fakeIO, getMessages, hasDb, insertChat, runSqlFile, snapshotConfig, weekOf } from "./helpers.js";

after(() => pool.end());

const { io, emitted } = fakeIO();
setIO(io);

const KEYS = [
  "off_hours_reply_enabled",
  "cs_open_time",
  "cs_close_time",
  "cs_open_days",
  ...CS_HOURS_KEYS,
  "off_hours_reply_message",
  "off_hours_reply_message_en_us",
];

const MON_TO_FRI = weekOf(["08:00-23:00", "08:00-23:00", "08:00-23:00", "08:00-23:00", "08:00-23:00", "closed", "closed"]);

/**
 * CS open for one minute a day, about twelve hours away from now: closed now,
 * whenever the suite runs.
 */
function closedNow(): OffHoursSettings {
  const wibMinute = Math.floor(Date.now() / 60000 + 7 * 60) % 1440;
  const openMinutes = (wibMinute + 720) % 1439;
  return {
    schedule: Array.from({ length: 7 }, () => ({ openMinutes, closeMinutes: openMinutes + 1 })),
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

const deleteWeeklyRows = () => pool.query("DELETE FROM list_chat_config WHERE config_key IN (?)", [CS_HOURS_KEYS]);

describe("automatic reply outside CS hours", { skip: !hasDb && "MYSQLDATABASE not set" }, () => {
  let restoreConfig: () => Promise<void>;

  before(async () => {
    await cleanupTestChats();
    await runSqlFile("deploy/sql/13_dbchanges_202612071000.sql");
    await runSqlFile("deploy/sql/14_dbchanges_202612081000.sql");
    restoreConfig = await snapshotConfig(KEYS);
  });
  after(async () => {
    await restoreConfig();
    await cleanupTestChats();
  });
  beforeEach(async () => {
    emitted.length = 0;
    // The tests that read the old hours rows must not see weekly rows the developer's database holds.
    await deleteWeeklyRows();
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

  test("every customer message in a closed period gets a reply", async () => {
    const id = await insertChat({ tag: "oh-every" });
    const settings = closedNow();
    assert.equal(await sendOffHoursReply(trigger(id, "oh-every"), { settings }), true);
    assert.equal(await sendOffHoursReply(trigger(id, "oh-every"), { settings }), true);
    assert.equal((await offHoursMessages(id)).length, 2);
  });

  test("three customer messages at once get three replies", async () => {
    const id = await insertChat({ tag: "oh-burst" });
    const settings = closedNow();
    const results = await Promise.all(
      [1, 2, 3].map(() => sendOffHoursReply(trigger(id, "oh-burst"), { settings })),
    );
    assert.deepEqual(results, [true, true, true]);
    assert.equal((await offHoursMessages(id)).length, 3);
    assert.equal(emitted.length, 3);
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
    const mondayNoon = new Date("2026-12-07T12:00:00+07:00");

    assert.equal(
      await sendOffHoursReply(trigger(id, "oh-open"), {
        now: mondayNoon,
        settings: { schedule: MON_TO_FRI, messages: { default: "x" } },
      }),
      false,
    );
    assert.equal(await sendOffHoursReply(trigger(id, "oh-open"), { settings: null }), false);
    assert.equal((await getMessages(id)).length, 0);
  });

  describe("the reply follows the weekly schedule", () => {
    // Mon-Fri 08:00-23:00, Saturday 09:00-13:00, Sunday closed (12 Dec 2026 is a Saturday).
    const week = weekOf(["08:00-23:00", "08:00-23:00", "08:00-23:00", "08:00-23:00", "08:00-23:00", "09:00-13:00", "closed"]);
    const settings: OffHoursSettings = {
      schedule: week,
      messages: { default: "Layanan {schedule}", id_ID: "Layanan {schedule}" },
    };
    const idTrigger = (id: number, tag: string) =>
      trigger(id, tag, { chat_data: { user_id: userOf(tag), category_id: 1, user_country_code: "id_ID" } });

    test("no reply inside the shorter Saturday window", async () => {
      const id = await insertChat({ tag: "oh-sat-open" });
      const saturday1259 = new Date("2026-12-12T12:59:00+07:00");
      assert.equal(await sendOffHoursReply(idTrigger(id, "oh-sat-open"), { now: saturday1259, settings }), false);
      assert.equal((await getMessages(id)).length, 0);
    });

    test("a reply from Saturday 13:00, with the schedule written into the text", async () => {
      const id = await insertChat({ tag: "oh-sat-closed" });
      const saturday1300 = new Date("2026-12-12T13:00:00+07:00");
      assert.equal(await sendOffHoursReply(idTrigger(id, "oh-sat-closed"), { now: saturday1300, settings }), true);
      const expected = "Layanan Senin–Jumat 08.00–23.00 WIB, Sabtu 09.00–13.00 WIB";
      assert.equal((await getMessages(id)).at(-1)!.message, expected);
      assert.equal((emitted[0]!.payload as { message: string }).message, expected);
    });

    test("a reply all day on a closed weekday", async () => {
      const id = await insertChat({ tag: "oh-sun" });
      const sundayNoon = new Date("2026-12-13T12:00:00+07:00");
      assert.equal(await sendOffHoursReply(idTrigger(id, "oh-sun"), { now: sundayNoon, settings }), true);
    });

    test("a text without {schedule} is stored as it is", async () => {
      const id = await insertChat({ tag: "oh-fixed" });
      const sundayNoon = new Date("2026-12-13T12:00:00+07:00");
      const fixed: OffHoursSettings = { schedule: week, messages: { default: "Tutup", id_ID: "Tutup" } };
      assert.equal(await sendOffHoursReply(idTrigger(id, "oh-fixed"), { now: sundayNoon, settings: fixed }), true);
      assert.equal((await getMessages(id)).at(-1)!.message, "Tutup");
    });

    test("the default text, which has no language, is written in Indonesian", async () => {
      const id = await insertChat({ tag: "oh-default" });
      const sundayNoon = new Date("2026-12-13T12:00:00+07:00");
      const onlyDefault: OffHoursSettings = { schedule: week, messages: { default: "Layanan {schedule}" } };
      const zhHk = trigger(id, "oh-default", {
        chat_data: { user_id: userOf("oh-default"), category_id: 1, user_country_code: "zh_HK" },
      });
      assert.equal(await sendOffHoursReply(zhHk, { now: sundayNoon, settings: onlyDefault }), true);
      assert.equal(
        (await getMessages(id)).at(-1)!.message,
        "Layanan Senin–Jumat 08.00–23.00 WIB, Sabtu 09.00–13.00 WIB",
      );
    });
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
    assert.deepEqual(settings?.schedule, MON_TO_FRI);
    assert.equal(settings?.messages.id_ID, DEFAULT_OFF_HOURS_MESSAGE);
  });

  test("readOffHoursSettings reads the weekly rows once they exist, and an unreadable week turns the feature off", async (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    await setConfig({
      off_hours_reply_enabled: "1",
      cs_open_time: "08:00",
      cs_close_time: "23:00",
      cs_open_days: "1,2,3,4,5",
      off_hours_reply_message: DEFAULT_OFF_HOURS_MESSAGE,
    });
    const values = ["closed", "10:00-16:00", "10:00-16:00", "10:00-16:00", "10:00-16:00", "10:00-16:00", "10:00-12:00"];
    for (const [i, key] of CS_HOURS_KEYS.entries()) {
      await pool.query("INSERT INTO list_chat_config (config_key, config_value) VALUES (?, ?)", [key, values[i]]);
    }
    assert.deepEqual((await readOffHoursSettings())?.schedule, weekOf(values));
    assert.equal(warn.mock.callCount(), 0);

    await setConfig({ cs_hours_4: "10:00" });
    assert.equal(await readOffHoursSettings(), null);
    assert.equal(warn.mock.callCount(), 1);
    const message = String(warn.mock.calls[0]!.arguments[0]);
    assert.ok(message.includes("cs_hours_1") && message.includes("cs_open_time"), message);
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
