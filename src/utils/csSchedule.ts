// Customer Support weekly schedule, in WIB (Asia/Jakarta): one window, or
// closed, for each weekday. Stored as seven list_chat_config rows
// cs_hours_1 ... cs_hours_7 (1 = Monday), value "HH:MM-HH:MM" or "closed".
// Pure module: no database access. Indonesia has no daylight saving, so WIB is
// a fixed UTC+7 and every calculation shifts the instant by 7 hours and reads
// the UTC fields, never the process time zone.

import { parseCsHours } from "./offHours.js";

/** Minutes after midnight WIB; null = closed that day. */
export type DayHours = { openMinutes: number; closeMinutes: number } | null;

/** Seven days, index 0 = Monday ... index 6 = Sunday. */
export type CsSchedule = DayHours[];

/** One weekday as the CRM sends and receives it; open and close are both null when closed. */
export type ApiDay = { day: number; open: string | null; close: string | null };

/** The list_chat_config rows of the week, Monday first. */
export const CS_HOURS_KEYS: string[] = [1, 2, 3, 4, 5, 6, 7].map((day) => `cs_hours_${day}`);

/** The rows that held the hours before the weekly schedule: one window, plus the open days. */
export const LEGACY_HOURS_KEYS = ["cs_open_time", "cs_close_time", "cs_open_days"];

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

/** The config key of an ISO weekday (1 = Monday ... 7 = Sunday). */
export function csHoursKey(isoDay: number): string {
  return `cs_hours_${isoDay}`;
}

/** "HH:MM", 00:00 to 23:59, as minutes after midnight; null when it is anything else. */
function clockToMinutes(raw: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(raw);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function minutesToClock(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  return `${String(hours).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** Reads one stored value: a window, null for "closed", undefined when it is invalid. */
export function parseDayValue(raw: unknown): DayHours | undefined {
  if (typeof raw !== "string") return undefined;
  const text = raw.trim();
  if (text.toLowerCase() === "closed") return null;
  const match = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(text);
  if (!match) return undefined;
  const [, openText = "", closeText = ""] = match;
  const openMinutes = clockToMinutes(openText);
  const closeMinutes = clockToMinutes(closeText);
  if (openMinutes === null || closeMinutes === null || openMinutes >= closeMinutes) return undefined;
  return { openMinutes, closeMinutes };
}

/** The stored form of one day: "HH:MM-HH:MM", or "closed". */
export function formatDayValue(day: DayHours): string {
  if (day === null) return "closed";
  return `${minutesToClock(day.openMinutes)}-${minutesToClock(day.closeMinutes)}`;
}

function hasOpenDay(schedule: CsSchedule): boolean {
  return schedule.some((day) => day !== null);
}

/**
 * Builds the week from the config rows (key -> value). When any cs_hours_* row
 * exists all seven must exist and be valid, with at least one open day; when
 * none exists the three legacy rows are used. Null when the schedule is missing
 * or unreadable.
 */
export function scheduleFromRows(config: Record<string, string>): CsSchedule | null {
  if (CS_HOURS_KEYS.some((key) => config[key] !== undefined)) {
    const schedule: CsSchedule = [];
    for (const key of CS_HOURS_KEYS) {
      const day = parseDayValue(config[key]);
      if (day === undefined) return null;
      schedule.push(day);
    }
    return hasOpenDay(schedule) ? schedule : null;
  }

  const legacy = parseCsHours({
    open: config.cs_open_time,
    close: config.cs_close_time,
    days: config.cs_open_days,
  });
  if (legacy === null) return null;
  const window = { openMinutes: legacy.openMinutes, closeMinutes: legacy.closeMinutes };
  return [1, 2, 3, 4, 5, 6, 7].map((day) => (legacy.openDays.includes(day) ? { ...window } : null));
}

/** Whether Customer Support is open at this moment: the WIB weekday's window, open <= minutes < close. */
export function isCsOpen(schedule: CsSchedule, at: Date): boolean {
  const shifted = new Date(at.getTime() + WIB_OFFSET_MS);
  const isoDay = shifted.getUTCDay() || 7;
  const hours = schedule[isoDay - 1];
  if (!hours) return false;
  const minutes = shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
  return minutes >= hours.openMinutes && minutes < hours.closeMinutes;
}

/** The week as the CRM reads it: seven entries, Monday first. */
export function scheduleToApi(schedule: CsSchedule): ApiDay[] {
  return schedule.map((hours, index) => ({
    day: index + 1,
    open: hours ? minutesToClock(hours.openMinutes) : null,
    close: hours ? minutesToClock(hours.closeMinutes) : null,
  }));
}

type ApiResult = { ok: true; schedule: CsSchedule } | { ok: false; message: string };

function fail(message: string): ApiResult {
  return { ok: false, message };
}

/** Checks the week the CRM sends; the message names the first problem found. */
export function scheduleFromApi(csHours: unknown): ApiResult {
  if (!Array.isArray(csHours)) return fail("csHours must be an array of seven days");
  if (csHours.length !== 7) return fail(`csHours must have exactly seven entries, one per day 1 to 7 (got ${csHours.length})`);

  const schedule: DayHours[] = Array(7).fill(null);
  const seen = new Set<number>();
  for (const entry of csHours) {
    if (typeof entry !== "object" || entry === null) return fail("every csHours entry must be an object with day, open and close");
    const { day, open, close } = entry as { day?: unknown; open?: unknown; close?: unknown };
    if (typeof day !== "number" || !Number.isInteger(day) || day < 1 || day > 7) {
      return fail(`day ${String(day)} is not a weekday from 1 (Monday) to 7 (Sunday)`);
    }
    if (seen.has(day)) return fail(`day ${day} appears more than once`);
    seen.add(day);

    if (open === null && close === null) {
      schedule[day - 1] = null;
      continue;
    }
    if (open === null || close === null) {
      return fail(`day ${day}: open and close must both be set or both be null`);
    }
    const openMinutes = typeof open === "string" ? clockToMinutes(open) : null;
    const closeMinutes = typeof close === "string" ? clockToMinutes(close) : null;
    if (openMinutes === null || closeMinutes === null) {
      return fail(`day ${day}: open and close must be HH:MM between 00:00 and 23:59`);
    }
    if (openMinutes >= closeMinutes) return fail(`day ${day}: open must be before close`);
    schedule[day - 1] = { openMinutes, closeMinutes };
  }

  if (!hasOpenDay(schedule)) return fail("at least one day must be open");
  return { ok: true, schedule };
}
