// Reads and saves the weekly Customer Support schedule in list_chat_config. It
// only touches the ten hours rows (cs_hours_1 ... cs_hours_7 and the old
// cs_open_time, cs_close_time, cs_open_days): saved before, put back after.
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { RowDataPacket } from "mysql2";
import { pool } from "../src/config/db.js";
import { readCsSchedule, saveCsSchedule } from "../src/services/csHoursService.js";
import { CS_HOURS_KEYS, LEGACY_HOURS_KEYS } from "../src/utils/csSchedule.js";
import { hasDb, snapshotConfig, weekOf } from "./helpers.js";

after(() => pool.end());

const ALL_KEYS = [...CS_HOURS_KEYS, ...LEGACY_HOURS_KEYS];

// Two different weeks, as stored and as read.
const VALUES_A = ["08:00-23:00", "08:00-23:00", "08:00-23:00", "08:00-23:00", "08:00-23:00", "09:00-13:00", "closed"];
const VALUES_B = ["closed", "10:00-16:00", "10:00-16:00", "10:00-16:00", "10:00-16:00", "10:00-16:00", "10:00-12:00"];
const WEEK_A = weekOf(VALUES_A);
const WEEK_B = weekOf(VALUES_B);
const MON_TO_FRI = weekOf(["08:00-23:00", "08:00-23:00", "08:00-23:00", "08:00-23:00", "08:00-23:00", "closed", "closed"]);

async function setRows(values: Record<string, string>): Promise<void> {
  for (const [key, value] of Object.entries(values)) {
    await pool.query(
      `INSERT INTO list_chat_config (config_key, config_value) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE config_value = VALUES(config_value)`,
      [key, value],
    );
  }
}

const deleteRows = (keys: string[]) => pool.query("DELETE FROM list_chat_config WHERE config_key IN (?)", [keys]);

/** The stored value of cs_hours_1 ... cs_hours_7; undefined for a row that does not exist. */
async function storedWeek(): Promise<(string | undefined)[]> {
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT config_key, config_value FROM list_chat_config WHERE config_key IN (?)",
    [CS_HOURS_KEYS],
  );
  const byKey = new Map(rows.map((row) => [row.config_key as string, row.config_value as string]));
  return CS_HOURS_KEYS.map((key) => byKey.get(key));
}

describe("weekly CS schedule in list_chat_config", { skip: !hasDb && "MYSQLDATABASE not set" }, () => {
  let restore: () => Promise<void>;

  before(async () => {
    restore = await snapshotConfig(ALL_KEYS);
  });
  after(async () => {
    await restore();
  });
  beforeEach(async () => {
    // Every test starts from the shipped old rows and no weekly rows.
    await deleteRows(CS_HOURS_KEYS);
    await setRows({ cs_open_time: "08:00", cs_close_time: "23:00", cs_open_days: "1,2,3,4,5" });
  });

  test("without the weekly rows the old three rows give the week", async (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    assert.deepEqual(await readCsSchedule(), MON_TO_FRI);
    assert.equal(warn.mock.callCount(), 0);
  });

  test("with all seven rows the week is read from them", async () => {
    // Spaces around a value and the case of "closed" do not matter.
    const stored = VALUES_A.map((value, i) => (i === 1 ? ` ${value} ` : value === "closed" ? "CLOSED" : value));
    await setRows(Object.fromEntries(CS_HOURS_KEYS.map((key, i) => [key, stored[i]!])));
    assert.deepEqual(await readCsSchedule(), WEEK_A);
  });

  test("six rows are unreadable: null, with one warning", async (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    await setRows(Object.fromEntries(CS_HOURS_KEYS.slice(0, 6).map((key) => [key, "08:00-23:00"])));
    assert.equal(await readCsSchedule(), null);
    assert.equal(warn.mock.callCount(), 1);
  });

  test("a value that is not HH:MM-HH:MM is unreadable: null, with one warning", async (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    await setRows(Object.fromEntries(CS_HOURS_KEYS.map((key) => [key, "08:00-23:00"])));
    await setRows({ cs_hours_3: "8:00-23:00" });
    assert.equal(await readCsSchedule(), null);
    assert.equal(warn.mock.callCount(), 1);
  });

  test("old rows that do not read give null, with one warning", async (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    await setRows({ cs_open_time: "23:00", cs_close_time: "08:00" });
    assert.equal(await readCsSchedule(), null);
    assert.equal(warn.mock.callCount(), 1);
  });

  test("nothing configured gives null without a warning", async (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    await deleteRows(LEGACY_HOURS_KEYS);
    assert.equal(await readCsSchedule(), null);
    assert.equal(warn.mock.callCount(), 0);
  });

  test("a database error gives null, with one warning", async (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    t.mock.method(pool, "query", async () => {
      throw new Error("connection lost");
    });
    assert.equal(await readCsSchedule(), null);
    assert.equal(warn.mock.callCount(), 1);
  });

  test("saving the week stores seven rows and reads back the same week", async () => {
    await saveCsSchedule(WEEK_A);
    assert.deepEqual(await storedWeek(), VALUES_A);
    assert.deepEqual(await readCsSchedule(), WEEK_A);
  });

  test("a second save replaces the first", async () => {
    await saveCsSchedule(WEEK_A);
    await saveCsSchedule(WEEK_B);
    assert.deepEqual(await storedWeek(), VALUES_B);
    assert.deepEqual(await readCsSchedule(), WEEK_B);
  });

  test("a new row gets its description, an existing row keeps its own", async () => {
    await setRows({ cs_hours_2: "08:00-23:00" });
    await pool.query("UPDATE list_chat_config SET description = 'set by hand' WHERE config_key = 'cs_hours_2'");
    await saveCsSchedule(WEEK_A);

    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT description FROM list_chat_config WHERE config_key IN (?) ORDER BY config_key",
      [CS_HOURS_KEYS],
    );
    assert.deepEqual(
      rows.map((row) => row.description),
      [
        "Customer Support hours on Monday, WIB: HH:MM-HH:MM, or closed",
        "set by hand",
        "Customer Support hours on Wednesday, WIB: HH:MM-HH:MM, or closed",
        "Customer Support hours on Thursday, WIB: HH:MM-HH:MM, or closed",
        "Customer Support hours on Friday, WIB: HH:MM-HH:MM, or closed",
        "Customer Support hours on Saturday, WIB: HH:MM-HH:MM, or closed",
        "Customer Support hours on Sunday, WIB: HH:MM-HH:MM, or closed",
      ],
    );
  });

  test("a save that fails half way changes no row", async (t) => {
    await saveCsSchedule(WEEK_A);
    const before = await storedWeek();

    const getConnection = pool.getConnection.bind(pool);
    t.mock.method(pool, "getConnection", async () => {
      const connection = await getConnection();
      const query = connection.query.bind(connection) as (...args: unknown[]) => unknown;
      let inserts = 0;
      t.mock.method(connection, "query", (...args: unknown[]) => {
        if (String(args[0]).includes("INSERT") && ++inserts === 4) throw new Error("fourth insert fails");
        return query(...args);
      });
      return connection;
    });

    await assert.rejects(saveCsSchedule(WEEK_B), /fourth insert fails/);
    assert.deepEqual(await storedWeek(), before);
  });

  test("two saves at once leave exactly one of the two weeks", async () => {
    // A few rounds, from no weekly rows and from seven rows: a deadlock or a mixed week would show.
    for (let round = 0; round < 10; round += 1) {
      await deleteRows(CS_HOURS_KEYS);
      if (round % 2 === 1) await saveCsSchedule(MON_TO_FRI);

      await Promise.all([saveCsSchedule(WEEK_A), saveCsSchedule(WEEK_B)]);

      const stored = JSON.stringify(await storedWeek());
      assert.ok(
        stored === JSON.stringify(VALUES_A) || stored === JSON.stringify(VALUES_B),
        `round ${round}: the rows are one of the two weeks, got ${stored}`,
      );
    }
  });
});
