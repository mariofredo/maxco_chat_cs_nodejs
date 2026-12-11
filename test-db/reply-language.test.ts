// The customer's country code on the chat, and the automatic replies in its
// language. Only looks at the chats it creates; the reply settings and the
// hours rows (old and weekly) are saved before and put back after.
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { RowDataPacket } from "mysql2";
import { pool } from "../src/config/db.js";
import { setIO } from "../src/sockets/io.js";
import { sendMessage } from "../src/services/chatService.js";
import { closeIdleChat, getAutoCloseTemplates } from "../src/services/autoCloseService.js";
import { type OffHoursSettings, readOffHoursSettings, sendOffHoursReply } from "../src/services/offHoursService.js";
import { AUTO_CLOSE_MESSAGE_KEYS, DEFAULT_AUTO_CLOSE_MESSAGES } from "../src/utils/autoClose.js";
import { CS_HOURS_KEYS } from "../src/utils/csSchedule.js";
import { DEFAULT_OFF_HOURS_MESSAGES, OFF_HOURS_MESSAGE_KEYS } from "../src/utils/offHours.js";
import type { ReplyLanguage } from "../src/utils/replyLanguage.js";
import {
  cleanupTestChats,
  fakeIO,
  getMessages,
  hasDb,
  insertChat,
  insertMessage,
  runSqlFile,
  snapshotConfig,
  weekOf,
} from "./helpers.js";

after(() => pool.end());

const { io, emitted } = fakeIO();
setIO(io);

const KEYS = [
  ...Object.values(AUTO_CLOSE_MESSAGE_KEYS),
  ...Object.values(OFF_HOURS_MESSAGE_KEYS),
  "off_hours_reply_enabled",
  "cs_open_time",
  "cs_close_time",
  "cs_open_days",
  ...CS_HOURS_KEYS,
];

const userOf = (tag: string) => `test-awc-${tag}`;

async function setConfig(values: Record<string, string>): Promise<void> {
  for (const [key, value] of Object.entries(values)) {
    await pool.query("UPDATE list_chat_config SET config_value = ? WHERE config_key = ?", [value, key]);
  }
}

const storedCode = async (id: number) =>
  ((await pool.query<RowDataPacket[]>("SELECT user_country_code FROM list_chats WHERE id = ?", [id]))[0][0]!)
    .user_country_code as string | null;

function customerSays(chatId: number, tag: string, country_code?: unknown) {
  return sendMessage({
    chat_id: chatId,
    sender_id: userOf(tag),
    sender_type: "user",
    sender_name: `Test ${tag}`,
    content_type: 1,
    message: "halo",
    country_code,
  } as Parameters<typeof sendMessage>[0]);
}

/** Closed now, whenever the suite runs (see off-hours-reply.test.ts). */
function closedNow(messages: OffHoursSettings["messages"]): OffHoursSettings {
  const wibMinute = Math.floor(Date.now() / 60000 + 7 * 60) % 1440;
  const openMinutes = (wibMinute + 720) % 1439;
  return { schedule: Array.from({ length: 7 }, () => ({ openMinutes, closeMinutes: openMinutes + 1 })), messages };
}

describe("automatic replies in the customer's language", { skip: !hasDb && "MYSQLDATABASE not set" }, () => {
  let restoreConfig: () => Promise<void>;

  before(async () => {
    await cleanupTestChats();
    await runSqlFile("deploy/sql/13_dbchanges_202612071000.sql");
    await runSqlFile("deploy/sql/14_dbchanges_202612081000.sql");
    restoreConfig = await snapshotConfig(KEYS);
    // The tests below set the old hours rows: no weekly rows from the developer's database may sit above them.
    await pool.query("DELETE FROM list_chat_config WHERE config_key IN (?)", [CS_HOURS_KEYS]);
  });
  after(async () => {
    await restoreConfig();
    await cleanupTestChats();
  });
  beforeEach(() => {
    emitted.length = 0;
  });

  test("a customer message keeps the latest country code on the chat", async () => {
    const id = await insertChat({ tag: "rl-store" });

    assert.equal((await customerSays(id, "rl-store", "zh-hk")).chat_data?.user_country_code, "zh_HK");
    assert.equal((await customerSays(id, "rl-store", "id_ID")).chat_data?.user_country_code, "id_ID");
    // No code, or one the server does not know: the stored code stays.
    assert.equal((await customerSays(id, "rl-store")).chat_data?.user_country_code, "id_ID");
    assert.equal((await customerSays(id, "rl-store", "fr_FR")).chat_data?.user_country_code, "id_ID");
    assert.equal(await storedCode(id), "id_ID");
  });

  test("an admin message does not change the code", async () => {
    const id = await insertChat({ tag: "rl-admin" });
    await customerSays(id, "rl-admin", "zh_CN");
    await sendMessage({
      chat_id: id,
      sender_id: "100063",
      sender_type: "admin",
      sender_name: "CS A",
      content_type: 1,
      message: "halo",
      country_code: "en_US",
    } as Parameters<typeof sendMessage>[0]);
    assert.equal(await storedCode(id), "zh_CN");
  });

  test("the code goes to the ticket the message is moved to", async () => {
    const old = await insertChat({ tag: "rl-moved", status: "closed", closedMinutesAgo: 5 });
    const res = await customerSays(old, "rl-moved", "zh_HK");
    assert.notEqual(Number(res.chat_id), old);
    assert.equal(res.chat_data?.user_country_code, "zh_HK");
    assert.equal(await storedCode(old), null);
  });

  test("off-hours reply in the chat's language, English without a code", async () => {
    const settings = closedNow({ default: "D", id_ID: "I", en_US: "E", zh_CN: "C", zh_HK: "H" });
    const cases: [string | null, string][] = [["zh_HK", "H"], ["zh_CN", "C"], ["id_ID", "I"], ["en_US", "E"], [null, "E"]];
    for (const [code, expected] of cases) {
      const tag = `rl-oh-${code ?? "none"}`;
      const id = await insertChat({ tag });
      emitted.length = 0;
      const trigger = {
        chat_id: id,
        sender_type: "user",
        previous_chat_id: null,
        chat_data: { user_id: userOf(tag), category_id: 1, user_country_code: code },
      };
      assert.equal(await sendOffHoursReply(trigger, { settings }), true, tag);
      assert.equal((await getMessages(id)).at(-1)!.message, expected, tag);
      assert.equal((emitted[0]!.payload as { message: string }).message, expected, tag);
    }
  });

  test("readOffHoursSettings reads the four texts; English is the fallback", async (t) => {
    const shipped = Object.fromEntries(
      (Object.keys(OFF_HOURS_MESSAGE_KEYS) as ReplyLanguage[]).map((l) => [
        OFF_HOURS_MESSAGE_KEYS[l],
        DEFAULT_OFF_HOURS_MESSAGES[l],
      ]),
    );
    await setConfig({
      ...shipped,
      off_hours_reply_enabled: "1",
      cs_open_time: "08:00",
      cs_close_time: "23:00",
      cs_open_days: "1,2,3,4,5",
    });
    assert.deepEqual(await readOffHoursSettings(), {
      schedule: weekOf(["08:00-23:00", "08:00-23:00", "08:00-23:00", "08:00-23:00", "08:00-23:00", "closed", "closed"]),
      messages: { default: DEFAULT_OFF_HOURS_MESSAGES.en_US, ...DEFAULT_OFF_HOURS_MESSAGES },
    });

    // Without the English text, the Indonesian one is the last resort.
    await setConfig({ off_hours_reply_message_en_us: " " });
    assert.equal((await readOffHoursSettings())?.messages.default, DEFAULT_OFF_HOURS_MESSAGES.id_ID);

    // Neither: no reply, with a warning.
    const warn = t.mock.method(console, "warn", () => {});
    await setConfig({ off_hours_reply_message: " " });
    assert.equal(await readOffHoursSettings(), null);
    assert.equal(warn.mock.callCount(), 1);
  });

  test("auto-close message in the chat's language, English without a code", async () => {
    const texts = {
      default: "D {name}",
      en_US: "Hi {name}, {minutes}",
      id_ID: "Halo {name}, {minutes}",
      zh_CN: "{name}，您好 {minutes}",
      zh_HK: "{name}，您好 {minutes}",
    };
    const cases: [string | null, string | null, string][] = [
      ["id_ID", "Budi", "Halo Budi, 10"],
      ["id_ID", null, "Halo Bapak/Ibu, 10"],
      ["zh_CN", null, "尊敬的客户，您好 10"],
      ["zh_HK", null, "尊貴的客戶，您好 10"],
      ["en_US", null, "Hi there, 10"],
      [null, "Ann", "Hi Ann, 10"],
    ];
    for (const [code, name, expected] of cases) {
      const tag = `rl-ac-${code ?? "none"}-${name ?? "noname"}`;
      const id = await insertChat({ tag, status: "active", userName: name });
      await pool.query("UPDATE list_chats SET user_country_code = ? WHERE id = ?", [code, id]);
      await insertMessage(id, "admin", "A1", 11);
      emitted.length = 0;

      assert.equal(await closeIdleChat(id, 10, texts), true, tag);
      assert.equal((await getMessages(id)).at(-1)!.message, expected, tag);
      assert.equal((emitted[0]!.payload as { message: string }).message, expected, tag);
    }
  });

  test("before file 14 (no column) messages still save and auto-close still runs", async (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    await pool.query("ALTER TABLE list_chats DROP COLUMN user_country_code");
    try {
      const id = await insertChat({ tag: "rl-nocol" });
      const res = await customerSays(id, "rl-nocol", "id_ID");
      assert.equal(res.chat_data?.user_country_code, undefined);
      assert.equal((await getMessages(id)).length, 1);
      assert.equal(warn.mock.callCount(), 1);

      const idle = await insertChat({ tag: "rl-nocol-ac", status: "active", userName: "Ann" });
      await insertMessage(idle, "admin", "A1", 11);
      assert.equal(await closeIdleChat(idle, 10, { default: "D", en_US: "Hi {name}", id_ID: "Halo {name}" }), true);
      assert.equal((await getMessages(idle)).at(-1)!.message, "Hi Ann");
    } finally {
      await runSqlFile("deploy/sql/14_dbchanges_202612081000.sql");
    }
  });

  test("getAutoCloseTemplates reads the four texts", async () => {
    await setConfig(
      Object.fromEntries(
        (Object.keys(AUTO_CLOSE_MESSAGE_KEYS) as ReplyLanguage[]).map((l) => [
          AUTO_CLOSE_MESSAGE_KEYS[l],
          DEFAULT_AUTO_CLOSE_MESSAGES[l],
        ]),
      ),
    );
    assert.deepEqual(await getAutoCloseTemplates(), {
      default: DEFAULT_AUTO_CLOSE_MESSAGES.en_US,
      ...DEFAULT_AUTO_CLOSE_MESSAGES,
    });
  });
});
