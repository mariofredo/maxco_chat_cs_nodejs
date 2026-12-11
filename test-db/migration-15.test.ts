// File 15 (deploy copy and handover copy) runs against the developer's real
// database: it only touches the seven cs_hours_* rows, the three old hours rows
// and the four off-hours reply texts, which are saved before and put back after.
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { RowDataPacket } from "mysql2";
import { pool } from "../src/config/db.js";
import { CS_HOURS_KEYS, LEGACY_HOURS_KEYS, scheduleFromRows } from "../src/utils/csSchedule.js";
import { DEFAULT_OFF_HOURS_MESSAGES, OFF_HOURS_MESSAGE_KEYS } from "../src/utils/offHours.js";
import { REPLY_LANGUAGES, type ReplyLanguage } from "../src/utils/replyLanguage.js";
import { fillSchedule } from "../src/utils/scheduleText.js";
import { hasDb, runSqlFile, snapshotConfig, weekOf } from "./helpers.js";

after(() => pool.end());

const MIGRATION_15 = "deploy/sql/15_dbchanges_202612111000.sql";
const MIGRATION_15_HANDOVER = "sql/dbchanges_202612111000.sql";

const TEXT_KEYS = REPLY_LANGUAGES.map((language) => OFF_HOURS_MESSAGE_KEYS[language]);
const ALL_KEYS = [...CS_HOURS_KEYS, ...LEGACY_HOURS_KEYS, ...TEXT_KEYS];

// The fixed hours each shipped reply carries, which {schedule} takes the place of.
const FIXED_FRAGMENTS: Record<ReplyLanguage, string> = {
  id_ID: "08.00–23.00 WIB (Senin–Jumat)",
  en_US: "08.00–23.00 WIB (Monday–Friday)",
  zh_CN: "08.00–23.00 WIB（周一至周五）",
  zh_HK: "08.00–23.00 WIB（星期一至星期五）",
};

/** The shipped text with only its hours fragment replaced: what file 15 must store. */
const CONVERTED: Record<ReplyLanguage, string> = Object.fromEntries(
  REPLY_LANGUAGES.map((language) => {
    const shipped = DEFAULT_OFF_HOURS_MESSAGES[language];
    assert.ok(shipped.includes(FIXED_FRAGMENTS[language]), `the shipped ${language} reply lacks its hours`);
    return [language, shipped.replace(FIXED_FRAGMENTS[language], "{schedule}")];
  }),
) as Record<ReplyLanguage, string>;

// The description of each reply-text row: as files 13 and 14 seed it, and as file 15 leaves it.
const OLD_SENTENCE = "It states the hours: change it when the hours change";
const NEW_SENTENCE = "{schedule} is replaced by the CS hours (cs_hours_1 ... cs_hours_7); a text without it states its own hours";
const description = (sentence: string): Record<ReplyLanguage, string> => ({
  id_ID: `Automatic reply to every customer message in a Customer Support chat outside CS hours. ${sentence}`,
  en_US: `Off-hours reply for country code en_US and for chats without a known code. ${sentence}`,
  zh_CN: `Off-hours reply for country code zh_CN. ${sentence}. Empty = off_hours_reply_message_en_us`,
  zh_HK: `Off-hours reply for country code zh_HK. ${sentence}. Empty = off_hours_reply_message_en_us`,
});
const OLD_DESCRIPTIONS = description(OLD_SENTENCE);
const NEW_DESCRIPTIONS = description(NEW_SENTENCE);

const WORK = "08:00-23:00";
const SHUT = "closed";
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

async function setRows(values: Record<string, string>): Promise<void> {
  for (const [key, value] of Object.entries(values)) {
    await pool.query(
      `INSERT INTO list_chat_config (config_key, config_value) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE config_value = VALUES(config_value)`,
      [key, value],
    );
  }
}

/** A reply-text row with its text and description, as files 13 and 14 leave it unless the test says otherwise. */
async function setText(language: ReplyLanguage, value: string, text: string = OLD_DESCRIPTIONS[language]): Promise<void> {
  await pool.query(
    `INSERT INTO list_chat_config (config_key, config_value, description) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE config_value = VALUES(config_value), description = VALUES(description)`,
    [OFF_HOURS_MESSAGE_KEYS[language], value, text],
  );
}

/** The four descriptions as stored, by language. */
async function storedDescriptions(): Promise<Record<string, string | null>> {
  return Object.fromEntries((await readRows(TEXT_KEYS)).map((row) => [row.config_key, row.description]));
}

const expectedDescriptions = (byLanguage: Record<ReplyLanguage, string>): Record<string, string> =>
  Object.fromEntries(REPLY_LANGUAGES.map((language) => [OFF_HOURS_MESSAGE_KEYS[language], byLanguage[language]]));

const deleteRows = (keys: string[]) => pool.query("DELETE FROM list_chat_config WHERE config_key IN (?)", [keys]);

/** The old hours rows at their shipped values, plus whatever the test changes. */
const legacy = (changed: Record<string, string> = {}): Record<string, string> => ({
  cs_open_time: "08:00",
  cs_close_time: "23:00",
  cs_open_days: "1,2,3,4,5",
  ...changed,
});

async function readRows(keys: string[]): Promise<RowDataPacket[]> {
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT config_key, config_value, description, updated_at FROM list_chat_config WHERE config_key IN (?) ORDER BY config_key",
    [keys],
  );
  return rows;
}

async function storedMap(keys: string[]): Promise<Record<string, string>> {
  return Object.fromEntries((await readRows(keys)).map((row) => [row.config_key, row.config_value]));
}

/** cs_hours_1 ... cs_hours_7 as stored, Monday first. */
async function storedWeek(): Promise<(string | undefined)[]> {
  const map = await storedMap(CS_HOURS_KEYS);
  return CS_HOURS_KEYS.map((key) => map[key]);
}

describe("migration 15: weekly CS hours and {schedule} reply texts", { skip: !hasDb && "MYSQLDATABASE not set" }, () => {
  let restore: (() => Promise<void>) | undefined;

  before(async () => {
    restore = await snapshotConfig(ALL_KEYS);
  });
  after(async () => {
    await restore?.();
  });
  beforeEach(async () => {
    // Every test starts from a database at the shipped values: no weekly rows,
    // the old hours rows, the four reply texts and descriptions as files 13 and 14 left them.
    await deleteRows(CS_HOURS_KEYS);
    await setRows(legacy());
    for (const language of REPLY_LANGUAGES) await setText(language, DEFAULT_OFF_HOURS_MESSAGES[language]);
  });

  for (const file of [MIGRATION_15, MIGRATION_15_HANDOVER]) {
    describe(file, () => {
      test("shipped values: Monday to Friday open, the weekend closed, the four texts converted", async () => {
        const last = await runSqlFile(file);
        assert.equal(Number(last?.cs_hours_rows), 7);
        assert.equal(Number(last?.schedule_texts), 4);
        assert.deepEqual(await storedWeek(), [WORK, WORK, WORK, WORK, WORK, SHUT, SHUT]);

        const texts = await storedMap(TEXT_KEYS);
        const week = weekOf((await storedWeek()) as string[]);
        for (const language of REPLY_LANGUAGES) {
          const stored = texts[OFF_HOURS_MESSAGE_KEYS[language]] as string;
          // Exactly the shipped text with its fixed hours replaced: catches a wrong boundary or a lost UTF-8 character.
          assert.equal(stored, CONVERTED[language], language);
          // And with the week the rows hold, the reply reads byte-identical to the shipped one.
          assert.equal(fillSchedule(stored, week, language), DEFAULT_OFF_HOURS_MESSAGES[language], language);
        }
      });

      test("the four descriptions move with the converted texts", async () => {
        assert.deepEqual(await storedDescriptions(), expectedDescriptions(OLD_DESCRIPTIONS)); // the starting point
        const last = await runSqlFile(file);
        assert.equal(Number(last?.schedule_texts), 4); // the closing SELECT does not count descriptions
        assert.deepEqual(await storedDescriptions(), expectedDescriptions(NEW_DESCRIPTIONS));
        assert.ok(Object.values(NEW_DESCRIPTIONS).every((text) => text.length <= 255)); // the column is VARCHAR(255)
      });

      test("a second run leaves the descriptions as they are", async () => {
        await runSqlFile(file);
        const before = await readRows(TEXT_KEYS);
        await runSqlFile(file);
        assert.deepEqual(await readRows(TEXT_KEYS), before);
        assert.deepEqual(await storedDescriptions(), expectedDescriptions(NEW_DESCRIPTIONS));
      });

      test("a description someone wrote is left alone when its text converts", async () => {
        await setText("id_ID", DEFAULT_OFF_HOURS_MESSAGES.id_ID, "My note on this text");
        // Same words, but not byte for byte: another letter case, and a trailing space.
        await setText("en_US", DEFAULT_OFF_HOURS_MESSAGES.en_US, OLD_DESCRIPTIONS.en_US.replace("Off-hours", "off-hours"));
        await setText("zh_CN", DEFAULT_OFF_HOURS_MESSAGES.zh_CN, `${OLD_DESCRIPTIONS.zh_CN} `);
        await runSqlFile(file);

        const stored = await storedDescriptions();
        assert.equal(stored.off_hours_reply_message, "My note on this text");
        assert.equal(stored.off_hours_reply_message_en_us, OLD_DESCRIPTIONS.en_US.replace("Off-hours", "off-hours"));
        assert.equal(stored.off_hours_reply_message_zh_cn, `${OLD_DESCRIPTIONS.zh_CN} `);
        assert.equal(stored.off_hours_reply_message_zh_hk, NEW_DESCRIPTIONS.zh_HK);
        // The texts converted all the same.
        assert.equal((await storedMap(TEXT_KEYS)).off_hours_reply_message, CONVERTED.id_ID);
      });

      test("an edited text that has no {schedule} keeps its description, one that has it gets the new one", async () => {
        await setText("en_US", "My own text 08.00–23.00");
        await setText("zh_HK", "My own text with {schedule}");
        await runSqlFile(file);

        const stored = await storedDescriptions();
        assert.equal(stored.off_hours_reply_message_en_us, OLD_DESCRIPTIONS.en_US);
        assert.equal(stored.off_hours_reply_message_zh_hk, NEW_DESCRIPTIONS.zh_HK);
        assert.equal(stored.off_hours_reply_message, NEW_DESCRIPTIONS.id_ID);
        assert.equal(stored.off_hours_reply_message_zh_cn, NEW_DESCRIPTIONS.zh_CN);
        assert.equal((await storedMap(TEXT_KEYS)).off_hours_reply_message_zh_hk, "My own text with {schedule}"); // the text is not touched
      });

      test("each row gets its description, with the English weekday", async () => {
        await runSqlFile(file);
        const descriptions = (await readRows(CS_HOURS_KEYS)).map((row) => [row.config_key, row.description]);
        assert.deepEqual(
          descriptions,
          WEEKDAYS.map((name, index) => [
            `cs_hours_${index + 1}`,
            `Customer Support hours on ${name}, WIB: HH:MM-HH:MM, or closed`,
          ]),
        );
      });

      test("the old rows say what the week is: their window on their days, the others closed", async () => {
        await setRows(legacy({ cs_open_time: "09:00", cs_close_time: "17:30", cs_open_days: "1,3" }));
        const last = await runSqlFile(file);
        assert.equal(Number(last?.cs_hours_rows), 7);
        const open = "09:00-17:30";
        assert.deepEqual(await storedWeek(), [open, SHUT, open, SHUT, SHUT, SHUT, SHUT]);
      });

      test("spaces in the old rows do not matter", async () => {
        await setRows(legacy({ cs_open_time: " 09:00", cs_close_time: "17:30 ", cs_open_days: " 1, 3 ,7" }));
        await runSqlFile(file);
        const open = "09:00-17:30";
        assert.deepEqual(await storedWeek(), [open, SHUT, open, SHUT, SHUT, SHUT, open]);
      });

      test("old rows that are missing take the shipped value", async () => {
        await deleteRows(LEGACY_HOURS_KEYS);
        await runSqlFile(file);
        assert.deepEqual(await storedWeek(), [WORK, WORK, WORK, WORK, WORK, SHUT, SHUT]);

        await deleteRows(CS_HOURS_KEYS);
        await deleteRows(["cs_close_time"]);
        await setRows(legacy({ cs_open_time: "07:30", cs_open_days: "2,4" }));
        await runSqlFile(file);
        const open = "07:30-23:00";
        assert.deepEqual(await storedWeek(), [SHUT, open, SHUT, open, SHUT, SHUT, SHUT]);
      });

      test("an old value nobody can read is copied as it is, so the week stays unreadable like before", async () => {
        await setRows(legacy({ cs_open_time: "8am" }));
        await runSqlFile(file);
        assert.deepEqual(await storedWeek(), ["8am-23:00", "8am-23:00", "8am-23:00", "8am-23:00", "8am-23:00", SHUT, SHUT]);
        assert.equal(scheduleFromRows(await storedMap([...CS_HOURS_KEYS, ...LEGACY_HOURS_KEYS])), null);
      });

      test("a second run changes no row and no text, and keeps what the CRM saved", async () => {
        await runSqlFile(file);
        await setRows({ cs_hours_2: "10:00-12:00" }); // what a CRM save does
        await setRows(legacy({ cs_open_time: "06:00", cs_close_time: "07:00", cs_open_days: "6" })); // old rows are no longer read
        const before = await readRows(ALL_KEYS);

        const last = await runSqlFile(file);
        assert.equal(Number(last?.cs_hours_rows), 7);
        assert.equal(Number(last?.schedule_texts), 4);
        assert.deepEqual(await readRows(ALL_KEYS), before);
        assert.deepEqual(await storedWeek(), [WORK, "10:00-12:00", WORK, WORK, WORK, SHUT, SHUT]);
      });

      test("a day someone set by SQL before the file ran is not overwritten", async () => {
        await setRows({ cs_hours_6: "09:00-13:00" });
        const last = await runSqlFile(file);
        assert.equal(Number(last?.cs_hours_rows), 7);
        assert.deepEqual(await storedWeek(), [WORK, WORK, WORK, WORK, WORK, "09:00-13:00", SHUT]);
      });

      test("a text edited by hand is left alone, the other three are converted", async () => {
        const mine = "My own text 08.00–23.00";
        await setRows({ off_hours_reply_message_en_us: mine });
        const last = await runSqlFile(file);
        assert.equal(Number(last?.cs_hours_rows), 7);
        assert.equal(Number(last?.schedule_texts), 3);

        const texts = await storedMap(TEXT_KEYS);
        assert.equal(texts.off_hours_reply_message_en_us, mine);
        assert.equal(texts.off_hours_reply_message, CONVERTED.id_ID);
        assert.equal(texts.off_hours_reply_message_zh_cn, CONVERTED.zh_CN);
        assert.equal(texts.off_hours_reply_message_zh_hk, CONVERTED.zh_HK);
      });

      test("a text that differs only in letter case or a trailing space counts as edited", async () => {
        // The column compares case-insensitively and ignores trailing spaces; the file must not.
        const lower = DEFAULT_OFF_HOURS_MESSAGES.id_ID.replace("Halo", "halo");
        const padded = `${DEFAULT_OFF_HOURS_MESSAGES.zh_CN} `;
        assert.notEqual(lower, DEFAULT_OFF_HOURS_MESSAGES.id_ID);
        await setRows({ off_hours_reply_message: lower, off_hours_reply_message_zh_cn: padded });
        const last = await runSqlFile(file);
        assert.equal(Number(last?.schedule_texts), 2);

        const texts = await storedMap(TEXT_KEYS);
        assert.equal(texts.off_hours_reply_message, lower);
        assert.equal(texts.off_hours_reply_message_zh_cn, padded);
        assert.equal(texts.off_hours_reply_message_en_us, CONVERTED.en_US);
        assert.equal(texts.off_hours_reply_message_zh_hk, CONVERTED.zh_HK);
      });

      test("a text row that does not exist is not created", async () => {
        await deleteRows(["off_hours_reply_message_zh_hk"]);
        const last = await runSqlFile(file);
        assert.equal(Number(last?.schedule_texts), 3);
        assert.equal((await storedMap(["off_hours_reply_message_zh_hk"])).off_hours_reply_message_zh_hk, undefined);
      });
    });
  }
});
