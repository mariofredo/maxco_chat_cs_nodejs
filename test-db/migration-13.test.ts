import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { RowDataPacket } from "mysql2";
import { pool } from "../src/config/db.js";
import { DEFAULT_OFF_HOURS_MESSAGE } from "../src/utils/offHours.js";
import { hasDb, runSqlFile } from "./helpers.js";

after(() => pool.end());

const MIGRATION_13 = "deploy/sql/13_dbchanges_202612071000.sql";
const MIGRATION_13_HANDOVER = "sql/dbchanges_202612071000.sql";
const KEYS = ["off_hours_reply_enabled", "cs_open_time", "cs_close_time", "cs_open_days", "off_hours_reply_message"];

async function readConfig(): Promise<Record<string, string>> {
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT config_key, config_value FROM list_chat_config WHERE config_key IN (?)",
    [KEYS],
  );
  return Object.fromEntries(rows.map((r) => [r.config_key, r.config_value]));
}

describe("migration 13: CS hours and off-hours reply settings", { skip: !hasDb && "MYSQLDATABASE not set" }, () => {
  let savedEnabled: string | undefined;

  before(async () => {
    savedEnabled = (await readConfig()).off_hours_reply_enabled;
  });

  after(async () => {
    // Put the switch back as it was; a row this suite created stays at the shipped 1.
    await pool.query("UPDATE list_chat_config SET config_value = ? WHERE config_key = 'off_hours_reply_enabled'", [
      savedEnabled ?? "1",
    ]);
  });

  for (const file of [MIGRATION_13, MIGRATION_13_HANDOVER]) {
    test(`${file} adds the switch turned on`, async () => {
      await pool.query("DELETE FROM list_chat_config WHERE config_key = 'off_hours_reply_enabled'");
      await runSqlFile(file);
      assert.equal((await readConfig()).off_hours_reply_enabled, "1");
    });
  }

  test("file 13 adds the five settings", async () => {
    const last = await runSqlFile(MIGRATION_13);
    assert.equal(Number(last?.off_hours_settings), 5);
    const map = await readConfig();
    assert.equal(map.cs_open_time, "08:00");
    assert.equal(map.cs_close_time, "23:00");
    assert.equal(map.cs_open_days, "1,2,3,4,5");
    assert.equal(map.off_hours_reply_message, DEFAULT_OFF_HOURS_MESSAGE); // catches a lost UTF-8 dash
  });

  test("running file 13 again keeps a value someone changed", async () => {
    await pool.query("UPDATE list_chat_config SET config_value = '1' WHERE config_key = 'off_hours_reply_enabled'");
    await runSqlFile(MIGRATION_13);
    assert.equal((await readConfig()).off_hours_reply_enabled, "1");
  });
});
