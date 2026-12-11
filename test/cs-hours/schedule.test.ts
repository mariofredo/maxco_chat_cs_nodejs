import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CS_HOURS_KEYS,
  LEGACY_HOURS_KEYS,
  csHoursKey,
  formatDayValue,
  isCsOpen,
  parseDayValue,
  scheduleFromApi,
  scheduleFromRows,
  scheduleToApi,
  type CsSchedule,
} from "../../src/utils/csSchedule.js";

// Instants written in WIB (UTC+7). 7 Dec 2026 is a Monday.
const wib = (s: string) => new Date(`${s}:00+07:00`);

const WEEKDAY = { openMinutes: 480, closeMinutes: 1380 };
const SATURDAY = { openMinutes: 540, closeMinutes: 780 };
// Mon-Fri 08:00-23:00, Sat 09:00-13:00, Sun closed.
const WEEK: CsSchedule = [WEEKDAY, WEEKDAY, WEEKDAY, WEEKDAY, WEEKDAY, SATURDAY, null];

test("keys: cs_hours_1 to cs_hours_7 and the three legacy keys", () => {
  assert.deepEqual(CS_HOURS_KEYS, [
    "cs_hours_1",
    "cs_hours_2",
    "cs_hours_3",
    "cs_hours_4",
    "cs_hours_5",
    "cs_hours_6",
    "cs_hours_7",
  ]);
  assert.deepEqual(LEGACY_HOURS_KEYS, ["cs_open_time", "cs_close_time", "cs_open_days"]);
  assert.equal(csHoursKey(1), "cs_hours_1");
  assert.equal(csHoursKey(7), "cs_hours_7");
});

test("parseDayValue reads a window or closed", () => {
  assert.deepEqual(parseDayValue("08:00-23:00"), { openMinutes: 480, closeMinutes: 1380 });
  assert.deepEqual(parseDayValue(" 09:30-13:05 "), { openMinutes: 570, closeMinutes: 785 });
  assert.equal(parseDayValue(" Closed "), null);
  assert.equal(parseDayValue("closed"), null);
  assert.equal(parseDayValue("CLOSED"), null);
});

test("parseDayValue rejects bad values (undefined, not closed)", () => {
  for (const raw of ["23:00-08:00", "08:00-08:00", "8:00-23:00", "24:00-25:00", "08:00-24:00", "08:60-23:00", "", 5, null, undefined]) {
    assert.equal(parseDayValue(raw), undefined, String(raw));
  }
});

test("formatDayValue round-trips both forms", () => {
  assert.equal(formatDayValue({ openMinutes: 480, closeMinutes: 1380 }), "08:00-23:00");
  assert.equal(formatDayValue({ openMinutes: 5, closeMinutes: 1439 }), "00:05-23:59");
  assert.equal(formatDayValue(null), "closed");
  for (const value of ["08:00-23:00", "09:30-13:05", "closed"]) {
    assert.equal(formatDayValue(parseDayValue(value) as never), value);
  }
});

function weekRows(values: string[]): Record<string, string> {
  return Object.fromEntries(values.map((value, i) => [CS_HOURS_KEYS[i], value]));
}

test("scheduleFromRows reads seven valid rows", () => {
  const rows = weekRows([
    "08:00-23:00",
    "08:00-23:00",
    "08:00-23:00",
    "08:00-23:00",
    "08:00-23:00",
    "09:00-13:00",
    "closed",
  ]);
  assert.deepEqual(scheduleFromRows(rows), WEEK);
});

test("scheduleFromRows falls back to the legacy three keys when no cs_hours row exists", () => {
  const schedule = scheduleFromRows({
    cs_open_time: "08:00",
    cs_close_time: "23:00",
    cs_open_days: "1,2,3,4,5",
  });
  assert.deepEqual(schedule, [WEEKDAY, WEEKDAY, WEEKDAY, WEEKDAY, WEEKDAY, null, null]);
});

test("scheduleFromRows: no rows and no legacy keys is null", () => {
  assert.equal(scheduleFromRows({}), null);
  assert.equal(scheduleFromRows({ unrelated: "x" }), null);
  assert.equal(scheduleFromRows({ cs_open_time: "08:00", cs_close_time: "23:00" }), null);
  assert.equal(scheduleFromRows({ cs_open_time: "23:00", cs_close_time: "08:00", cs_open_days: "1" }), null);
});

test("scheduleFromRows: any cs_hours row means all seven must be there and valid", () => {
  const six = weekRows(Array(6).fill("08:00-23:00"));
  assert.equal(scheduleFromRows(six), null);

  const oneBad = weekRows(Array(7).fill("08:00-23:00"));
  oneBad.cs_hours_3 = "25:00-26:00";
  assert.equal(scheduleFromRows(oneBad), null);

  const emptyValue = weekRows(Array(7).fill("08:00-23:00"));
  emptyValue.cs_hours_7 = "";
  assert.equal(scheduleFromRows(emptyValue), null);

  assert.equal(scheduleFromRows(weekRows(Array(7).fill("closed"))), null);

  // A single row must not fall back to the legacy keys either.
  assert.equal(
    scheduleFromRows({
      cs_hours_1: "08:00-23:00",
      cs_open_time: "08:00",
      cs_close_time: "23:00",
      cs_open_days: "1,2,3,4,5",
    }),
    null,
  );
});

test("scheduleFromRows: cs_hours rows win over the legacy keys", () => {
  const rows = {
    ...weekRows(["09:00-17:00", "closed", "closed", "closed", "closed", "closed", "closed"]),
    cs_open_time: "08:00",
    cs_close_time: "23:00",
    cs_open_days: "1,2,3,4,5",
  };
  assert.deepEqual(scheduleFromRows(rows), [{ openMinutes: 540, closeMinutes: 1020 }, null, null, null, null, null, null]);
});

test("isCsOpen around the edges, per weekday", () => {
  assert.equal(isCsOpen(WEEK, wib("2026-12-07T07:59")), false);
  assert.equal(isCsOpen(WEEK, wib("2026-12-07T08:00")), true);
  assert.equal(isCsOpen(WEEK, wib("2026-12-07T22:59")), true);
  assert.equal(isCsOpen(WEEK, wib("2026-12-07T23:00")), false);
  assert.equal(isCsOpen(WEEK, wib("2026-12-12T08:59")), false); // Saturday
  assert.equal(isCsOpen(WEEK, wib("2026-12-12T09:00")), true);
  assert.equal(isCsOpen(WEEK, wib("2026-12-12T12:59")), true);
  assert.equal(isCsOpen(WEEK, wib("2026-12-12T13:00")), false);
  assert.equal(isCsOpen(WEEK, wib("2026-12-13T12:00")), false); // Sunday, closed
});

test("isCsOpen does not depend on the process time zone", () => {
  const saved = process.env.TZ;
  try {
    for (const tz of ["UTC", "America/New_York", "Asia/Jakarta"]) {
      process.env.TZ = tz;
      assert.equal(isCsOpen(WEEK, wib("2026-12-07T07:59")), false, tz);
      assert.equal(isCsOpen(WEEK, wib("2026-12-07T08:00")), true, tz);
      assert.equal(isCsOpen(WEEK, wib("2026-12-07T22:59")), true, tz);
      assert.equal(isCsOpen(WEEK, wib("2026-12-07T23:00")), false, tz);
      assert.equal(isCsOpen(WEEK, wib("2026-12-12T08:59")), false, tz);
      assert.equal(isCsOpen(WEEK, wib("2026-12-12T09:00")), true, tz);
      assert.equal(isCsOpen(WEEK, wib("2026-12-12T12:59")), true, tz);
      assert.equal(isCsOpen(WEEK, wib("2026-12-12T13:00")), false, tz);
      assert.equal(isCsOpen(WEEK, wib("2026-12-13T12:00")), false, tz);
    }
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
});

test("scheduleToApi lists seven days, Monday first, closed as null/null", () => {
  assert.deepEqual(scheduleToApi(WEEK), [
    { day: 1, open: "08:00", close: "23:00" },
    { day: 2, open: "08:00", close: "23:00" },
    { day: 3, open: "08:00", close: "23:00" },
    { day: 4, open: "08:00", close: "23:00" },
    { day: 5, open: "08:00", close: "23:00" },
    { day: 6, open: "09:00", close: "13:00" },
    { day: 7, open: null, close: null },
  ]);
});

test("scheduleFromApi round-trips scheduleToApi, in any order", () => {
  assert.deepEqual(scheduleFromApi(scheduleToApi(WEEK)), { ok: true, schedule: WEEK });
  assert.deepEqual(scheduleFromApi([...scheduleToApi(WEEK)].reverse()), { ok: true, schedule: WEEK });
});

function failure(csHours: unknown): string {
  const result = scheduleFromApi(csHours);
  assert.equal(result.ok, false, JSON.stringify(csHours));
  return result.ok ? "" : result.message;
}

test("scheduleFromApi rejects what is not a valid week", () => {
  const valid = scheduleToApi(WEEK);
  const withDay = (index: number, entry: unknown) => valid.map((d, i) => (i === index ? entry : d));

  assert.ok(failure("nope").length > 0);
  assert.ok(failure(undefined).length > 0);
  assert.ok(failure(valid.slice(0, 6)).length > 0);
  assert.ok(failure([...valid, { day: 1, open: null, close: null }]).length > 0);

  assert.match(failure(withDay(3, { day: 2, open: "08:00", close: "23:00" })), /2/); // duplicate day
  assert.match(failure(withDay(6, { day: 8, open: null, close: null })), /8/);
  assert.match(failure(withDay(0, { day: 1, open: "10:00", close: "10:00" })), /1/);
  assert.match(failure(withDay(4, { day: 5, open: "11:00", close: "09:00" })), /5/);
  assert.match(failure(withDay(2, { day: 3, open: "10:00", close: null })), /3/);
  assert.match(failure(withDay(1, { day: 2, open: null, close: "10:00" })), /2/);
  assert.match(failure(withDay(5, { day: 6, open: "09:00", close: "24:00" })), /6/);
  assert.match(failure(withDay(5, { day: 6, open: "9:00", close: "13:00" })), /6/);
  assert.match(failure(withDay(5, { day: 6, open: 900, close: 1300 })), /6/);
  assert.ok(failure(withDay(5, null)).length > 0);
  assert.ok(failure(withDay(5, { day: "6", open: "09:00", close: "13:00" })).length > 0);
});

test("scheduleFromApi rejects a week with no open day", () => {
  const allClosed = [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, open: null, close: null }));
  assert.ok(failure(allClosed).length > 0);
});
