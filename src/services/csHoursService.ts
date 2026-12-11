import type { RowDataPacket } from "mysql2";
import { pool } from "../config/db.js";
import {
  CS_HOURS_KEYS,
  type CsSchedule,
  LEGACY_HOURS_KEYS,
  csHoursKey,
  formatDayValue,
  scheduleFromRows,
} from "../utils/csSchedule.js";

const HOURS_KEYS = [...CS_HOURS_KEYS, ...LEGACY_HOURS_KEYS];

const WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/**
 * The weekly Customer Support schedule from list_chat_config, read on every
 * call so a change applies without a restart: the seven cs_hours_* rows, or the
 * old cs_open_time / cs_close_time / cs_open_days rows while no weekly row
 * exists. Null (with one warning) when rows exist but do not make a valid week,
 * or the database cannot be read; null without a warning when none of the hours
 * rows exists.
 */
export async function readCsSchedule(): Promise<CsSchedule | null> {
  let config: Record<string, string>;
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT config_key, config_value FROM list_chat_config WHERE config_key IN (?)",
      [HOURS_KEYS],
    );
    config = Object.fromEntries(
      rows.filter((row) => row.config_value !== null).map((row) => [row.config_key, String(row.config_value)]),
    );
  } catch (err) {
    console.warn("Failed to read the Customer Support hours.", err);
    return null;
  }

  const schedule = scheduleFromRows(config);
  if (schedule === null && HOURS_KEYS.some((key) => config[key] !== undefined)) {
    console.warn(
      "The Customer Support hours cannot be read: cs_hours_1 ... cs_hours_7 (or, while none exists, cs_open_time / cs_close_time / cs_open_days) are missing or invalid.",
    );
  }
  return schedule;
}

/**
 * Replaces the whole week: the seven rows are upserted in key order inside one
 * transaction on one connection, so a failure leaves every row as it was and
 * two saves at once queue behind each other (the last one wins). A row created
 * here gets its description; an existing row keeps its own, only the value changes.
 */
export async function saveCsSchedule(schedule: CsSchedule): Promise<void> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    for (const [index, day] of schedule.entries()) {
      await conn.query(
        `INSERT INTO list_chat_config (config_key, config_value, description) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE config_value = VALUES(config_value)`,
        [
          csHoursKey(index + 1),
          formatDayValue(day),
          `Customer Support hours on ${WEEKDAY_NAMES[index]}, WIB: HH:MM-HH:MM, or closed`,
        ],
      );
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}
