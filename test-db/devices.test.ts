// A user keeps at most 10 devices (the push multicast takes 500 tokens at most,
// and one bad batch used to stop the push for that user for good).
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { RowDataPacket } from "mysql2";
import { pool } from "../src/config/db.js";
import { getUserDevices, registerDevice } from "../src/services/deviceService.js";
import { hasDb } from "./helpers.js";

after(() => pool.end());

const USER = "test-awc-dev";
const clean = () => pool.query("DELETE FROM list_user_devices WHERE user_id LIKE 'test-awc-%'");

describe("device registration", { skip: !hasDb && "MYSQLDATABASE not set" }, () => {
  before(clean);
  beforeEach(clean);
  after(clean);

  test("12 registrations leave the newest 10", async () => {
    for (let i = 1; i <= 12; i++) {
      await registerDevice(USER, `test-awc-token-${i}`, "android");
    }
    // Count the rows themselves: getUserDevices has its own LIMIT 10 and would hide a missing eviction.
    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT COUNT(*) AS n FROM list_user_devices WHERE user_id = ?",
      [USER],
    );
    assert.equal(rows[0]?.n, 10);
    const devices = await getUserDevices(USER);
    assert.equal(devices.length, 10);
    const tokens = devices.map((d) => d.fcm_token).sort();
    const expected = Array.from({ length: 10 }, (_, i) => `test-awc-token-${i + 3}`).sort();
    assert.deepEqual(tokens, expected);
  });

  test("registering the same token twice leaves one row, and the platform is normalised", async () => {
    await registerDevice(USER, "test-awc-same", "android");
    await registerDevice(USER, "test-awc-same", "IOS");
    const devices = await getUserDevices(USER);
    assert.equal(devices.length, 1);
    assert.equal(devices[0]?.platform, "ios");
  });

  test("getUserDevices returns at most 10 rows even when more are stored", async () => {
    for (let i = 1; i <= 12; i++) {
      await pool.query(
        "INSERT INTO list_user_devices (user_id, fcm_token, platform) VALUES (?, ?, 'android')",
        [USER, `test-awc-raw-${i}`],
      );
    }
    assert.equal((await getUserDevices(USER)).length, 10);
  });
});
