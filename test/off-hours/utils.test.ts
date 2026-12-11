import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_OFF_HOURS_MESSAGE,
  isCsOpen,
  isOffHoursReplyEnabled,
  parseCsHours,
} from "../../src/utils/offHours.js";

// Instants written in WIB (UTC+7). 7 Dec 2026 is a Monday.
const wib = (s: string) => new Date(`${s}:00+07:00`);
const DEFAULT = parseCsHours({ open: "08:00", close: "23:00", days: "1,2,3,4,5" })!;

test("parseCsHours reads the shipped settings", () => {
  assert.deepEqual(parseCsHours({ open: "08:00", close: "23:00", days: "1,2,3,4,5" }), {
    openMinutes: 480,
    closeMinutes: 1380,
    openDays: [1, 2, 3, 4, 5],
  });
  assert.deepEqual(parseCsHours({ open: "08:00", close: "23:00", days: " 5, 1,1 " })?.openDays, [1, 5]);
});

test("parseCsHours rejects bad values", () => {
  for (const raw of [
    { open: "8", close: "23:00", days: "1" },
    { open: "08:00", close: "24:00", days: "1" },
    { open: "23:00", close: "08:00", days: "1" },
    { open: "08:00", close: "08:00", days: "1" },
    { open: "08:00", close: "23:00", days: "" },
    { open: "08:00", close: "23:00", days: "0,8" },
    { open: "08:00", close: "23:00", days: "abc" },
    {},
  ]) {
    assert.equal(parseCsHours(raw), null, JSON.stringify(raw));
  }
});

test("isOffHoursReplyEnabled is on only for 1", () => {
  assert.equal(isOffHoursReplyEnabled("1"), true);
  assert.equal(isOffHoursReplyEnabled(" 1 "), true);
  for (const raw of ["0", "", "true", undefined, null]) {
    assert.equal(isOffHoursReplyEnabled(raw), false, String(raw));
  }
});

test("isCsOpen around the edges", () => {
  assert.equal(isCsOpen(DEFAULT, wib("2026-12-07T07:59")), false);
  assert.equal(isCsOpen(DEFAULT, wib("2026-12-07T08:00")), true);
  assert.equal(isCsOpen(DEFAULT, wib("2026-12-07T22:59")), true);
  assert.equal(isCsOpen(DEFAULT, wib("2026-12-07T23:00")), false);
  assert.equal(isCsOpen(DEFAULT, wib("2026-12-12T12:00")), false); // Saturday
  assert.equal(isCsOpen(DEFAULT, wib("2026-12-13T12:00")), false); // Sunday
});

test("results do not depend on the process time zone", () => {
  const saved = process.env.TZ;
  try {
    for (const tz of ["UTC", "America/New_York", "Asia/Jakarta"]) {
      process.env.TZ = tz;
      assert.equal(isCsOpen(DEFAULT, wib("2026-12-07T07:59")), false, tz);
    }
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
});

test("default message is the given text and fits the config column", () => {
  assert.equal(
    DEFAULT_OFF_HOURS_MESSAGE,
    "Halo, terima kasih telah menghubungi Customer Support Maxco Futures. Layanan kami tersedia 08.00–23.00 WIB (Senin–Jumat). Saat ini di luar jam operasional — pesan Anda akan dibalas pada jam kerja berikutnya.",
  );
  assert.ok(DEFAULT_OFF_HOURS_MESSAGE.length <= 255);
});
