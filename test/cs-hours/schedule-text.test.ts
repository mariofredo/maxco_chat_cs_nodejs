import { test } from "node:test";
import assert from "node:assert/strict";
import { fillSchedule, renderSchedule } from "../../src/utils/scheduleText.js";
import { parseDayValue, type CsSchedule, type DayHours } from "../../src/utils/csSchedule.js";
import { DEFAULT_OFF_HOURS_MESSAGES } from "../../src/utils/offHours.js";
import { REPLY_LANGUAGES, type ReplyLanguage } from "../../src/utils/replyLanguage.js";

// Seven values, Monday first, each "HH:MM-HH:MM" or "closed".
function week(...values: string[]): CsSchedule {
  assert.equal(values.length, 7);
  return values.map((value) => {
    const day = parseDayValue(value);
    assert.notEqual(day, undefined, `bad day value ${value}`);
    return day as DayHours;
  });
}

const WORK = "08:00-23:00";
const SHUT = "closed";

// Monday to Friday 08:00-23:00, weekend closed: the hours the default reply texts state.
const defaultWeek = week(WORK, WORK, WORK, WORK, WORK, SHUT, SHUT);

test("Monday to Friday renders as one group with the days in brackets, in every language", () => {
  assert.equal(renderSchedule(defaultWeek, "id_ID"), "08.00–23.00 WIB (Senin–Jumat)");
  assert.equal(renderSchedule(defaultWeek, "en_US"), "08.00–23.00 WIB (Monday–Friday)");
  assert.equal(renderSchedule(defaultWeek, "zh_CN"), "08.00–23.00 WIB（周一至周五）");
  assert.equal(renderSchedule(defaultWeek, "zh_HK"), "08.00–23.00 WIB（星期一至星期五）");
});

// The fixed fragment each default reply carries today where {schedule} will go.
const FIXED_FRAGMENTS: Record<ReplyLanguage, string> = {
  id_ID: "08.00–23.00 WIB (Senin–Jumat)",
  en_US: "08.00–23.00 WIB (Monday–Friday)",
  zh_CN: "08.00–23.00 WIB（周一至周五）",
  zh_HK: "08.00–23.00 WIB（星期一至星期五）",
};

for (const language of REPLY_LANGUAGES) {
  test(`${language}: the default week fills the default reply byte-identical to today's`, () => {
    const original = DEFAULT_OFF_HOURS_MESSAGES[language];
    const fragment = FIXED_FRAGMENTS[language];
    assert.ok(original.includes(fragment), `the default ${language} reply does not contain ${fragment}`);

    const template = original.replace(fragment, "{schedule}");
    assert.notEqual(template, original);
    assert.equal(fillSchedule(template, defaultWeek, language), original);
  });
}

test("a Saturday with its own window becomes a second group, days first", () => {
  const withSaturday = week(WORK, WORK, WORK, WORK, WORK, "09:00-13:00", SHUT);
  assert.equal(renderSchedule(withSaturday, "id_ID"), "Senin–Jumat 08.00–23.00 WIB, Sabtu 09.00–13.00 WIB");
  assert.equal(renderSchedule(withSaturday, "en_US"), "Monday–Friday 08.00–23.00 WIB, Saturday 09.00–13.00 WIB");
  assert.equal(renderSchedule(withSaturday, "zh_CN"), "周一至周五 08.00–23.00 WIB，周六 09.00–13.00 WIB");
});

test("days that are not consecutive are listed, with the Chinese enumeration comma", () => {
  const monWedFri = week(WORK, SHUT, WORK, SHUT, WORK, SHUT, SHUT);
  assert.equal(renderSchedule(monWedFri, "id_ID"), "08.00–23.00 WIB (Senin, Rabu, Jumat)");
  assert.equal(renderSchedule(monWedFri, "zh_CN"), "08.00–23.00 WIB（周一、周三、周五）");
});

test("a run of three or more consecutive days is a range, shorter runs are listed", () => {
  const days1235 = week(WORK, WORK, WORK, SHUT, WORK, SHUT, SHUT);
  assert.equal(renderSchedule(days1235, "id_ID"), "08.00–23.00 WIB (Senin–Rabu, Jumat)");

  const days12 = week(WORK, WORK, SHUT, SHUT, SHUT, SHUT, SHUT);
  assert.equal(renderSchedule(days12, "id_ID"), "08.00–23.00 WIB (Senin, Selasa)");
});

test("all seven days alike read every day", () => {
  const everyDay = week(WORK, WORK, WORK, WORK, WORK, WORK, WORK);
  assert.equal(renderSchedule(everyDay, "id_ID"), "08.00–23.00 WIB (setiap hari)");
  assert.equal(renderSchedule(everyDay, "en_US"), "08.00–23.00 WIB (every day)");
  assert.equal(renderSchedule(everyDay, "zh_CN"), "08.00–23.00 WIB（每天）");
});

test("days with the same window share a group even with another window between them", () => {
  const split = week("08:00-17:00", "09:00-12:00", "08:00-17:00", SHUT, SHUT, SHUT, SHUT);
  assert.equal(renderSchedule(split, "id_ID"), "Senin, Rabu 08.00–17.00 WIB, Selasa 09.00–12.00 WIB");
});

test("minutes are zero-padded", () => {
  const early = week("09:05-17:30", SHUT, SHUT, SHUT, SHUT, SHUT, SHUT);
  assert.equal(renderSchedule(early, "en_US"), "09.05–17.30 WIB (Monday)");
});

test("fillSchedule replaces every {schedule} in the text", () => {
  assert.equal(
    fillSchedule("Open {schedule}. Again: {schedule}.", defaultWeek, "en_US"),
    "Open 08.00–23.00 WIB (Monday–Friday). Again: 08.00–23.00 WIB (Monday–Friday).",
  );
});

test("fillSchedule returns a text without the placeholder unchanged", () => {
  const text = "No placeholder here, 08.00–23.00 WIB (Monday–Friday).";
  assert.equal(fillSchedule(text, defaultWeek, "en_US"), text);
});
