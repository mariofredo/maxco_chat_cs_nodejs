import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { RowDataPacket } from "mysql2";
import { pool } from "../src/config/db.js";
import { AUTO_CLOSE_MESSAGE_KEYS, DEFAULT_AUTO_CLOSE_MESSAGES } from "../src/utils/autoClose.js";
import { DEFAULT_OFF_HOURS_MESSAGES, OFF_HOURS_MESSAGE_KEYS } from "../src/utils/offHours.js";
import { hasDb, runSqlFile } from "./helpers.js";

after(() => pool.end());

const MIGRATION_14 = "deploy/sql/14_dbchanges_202612081000.sql";
const MIGRATION_14_HANDOVER = "sql/dbchanges_202612081000.sql";

/** The six rows file 14 adds: key -> shipped text. */
const SEEDED: Record<string, string> = Object.fromEntries([
  ...(["id_ID", "zh_CN", "zh_HK"] as const).map((l) => [AUTO_CLOSE_MESSAGE_KEYS[l], DEFAULT_AUTO_CLOSE_MESSAGES[l]]),
  ...(["en_US", "zh_CN", "zh_HK"] as const).map((l) => [OFF_HOURS_MESSAGE_KEYS[l], DEFAULT_OFF_HOURS_MESSAGES[l]]),
]);

async function readConfig(): Promise<Record<string, string>> {
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT config_key, config_value FROM list_chat_config WHERE config_key IN (?)",
    [Object.keys(SEEDED)],
  );
  return Object.fromEntries(rows.map((r) => [r.config_key, r.config_value]));
}

async function countryColumn(): Promise<RowDataPacket | undefined> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COLUMN_TYPE AS type, IS_NULLABLE AS nullable FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'list_chats' AND COLUMN_NAME = 'user_country_code'`,
  );
  return rows[0];
}

describe("migration 14: reply language", { skip: !hasDb && "MYSQLDATABASE not set" }, () => {
  let savedZhHk: string | undefined;

  before(async () => {
    savedZhHk = (await readConfig()).auto_close_message_zh_hk;
  });

  after(async () => {
    // Put back what was there; rows this suite created keep the shipped text.
    await pool.query("UPDATE list_chat_config SET config_value = ? WHERE config_key = 'auto_close_message_zh_hk'", [
      savedZhHk ?? DEFAULT_AUTO_CLOSE_MESSAGES.zh_HK,
    ]);
  });

  test("file 14 adds the column when it is missing, and the six texts", async () => {
    if (await countryColumn()) await pool.query("ALTER TABLE list_chats DROP COLUMN user_country_code");
    await pool.query("DELETE FROM list_chat_config WHERE config_key IN (?)", [Object.keys(SEEDED)]);
    const last = await runSqlFile(MIGRATION_14);
    assert.equal(Number(last?.user_country_code_column), 1);
    assert.equal(Number(last?.reply_language_settings), 6);
    assert.deepEqual({ ...(await countryColumn()) }, { type: "varchar(10)", nullable: "YES" });
    assert.deepEqual(await readConfig(), SEEDED); // catches a lost UTF-8 character
  });

  test("running 14 again (either copy) keeps the column and a changed text", async () => {
    await pool.query("UPDATE list_chat_config SET config_value = 'changed' WHERE config_key = 'auto_close_message_zh_hk'");
    for (const file of [MIGRATION_14, MIGRATION_14_HANDOVER]) {
      const last = await runSqlFile(file);
      assert.equal(Number(last?.user_country_code_column), 1, file);
      assert.equal(Number(last?.reply_language_settings), 6, file);
    }
    assert.equal((await readConfig()).auto_close_message_zh_hk, "changed");
  });
});
