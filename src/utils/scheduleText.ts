// The {schedule} placeholder of the off-hours reply: the week's opening hours
// written out in the customer's language. Pure module: no database access.
//
// Days with the same window form a group, groups ordered by their first
// weekday; closed days are never named. One group reads "08.00–23.00 WIB
// (Senin–Jumat)", several read "Senin–Jumat 08.00–23.00 WIB, Sabtu 09.00–13.00 WIB".

import type { CsSchedule } from "./csSchedule.js";
import type { ReplyLanguage } from "./replyLanguage.js";

export const SCHEDULE_PLACEHOLDER = "{schedule}";

type Words = {
  /** Monday first. */
  days: string[];
  everyDay: string;
  /** Between the first and last day of a run of three or more days. */
  range: string;
  /** Between days of one group that are not in a range. */
  list: string;
  /** Between the groups of a week with several windows. */
  groups: string;
  open: string;
  close: string;
};

const WORDS: Record<ReplyLanguage, Words> = {
  id_ID: {
    days: ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"],
    everyDay: "setiap hari",
    range: "–",
    list: ", ",
    groups: ", ",
    open: " (",
    close: ")",
  },
  en_US: {
    days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    everyDay: "every day",
    range: "–",
    list: ", ",
    groups: ", ",
    open: " (",
    close: ")",
  },
  zh_CN: {
    days: ["周一", "周二", "周三", "周四", "周五", "周六", "周日"],
    everyDay: "每天",
    range: "至",
    list: "、",
    groups: "，",
    open: "（",
    close: "）",
  },
  zh_HK: {
    days: ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"],
    everyDay: "每天",
    range: "至",
    list: "、",
    groups: "，",
    open: "（",
    close: "）",
  },
};

/** Minutes after midnight as "HH.MM". */
function clock(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  return `${String(hours).padStart(2, "0")}.${String(minutes % 60).padStart(2, "0")}`;
}

/** The days (0 = Monday) of one group as words: runs of three or more are ranges, the rest listed. */
function describeDays(days: number[], words: Words): string {
  if (days.length === 7) return words.everyDay;

  const parts: string[] = [];
  let index = 0;
  while (index < days.length) {
    let end = index;
    while (end + 1 < days.length && days[end + 1] === (days[end] as number) + 1) end += 1;
    if (end - index + 1 >= 3) {
      parts.push(`${words.days[days[index] as number]}${words.range}${words.days[days[end] as number]}`);
    } else {
      for (let day = index; day <= end; day += 1) parts.push(words.days[days[day] as number] as string);
    }
    index = end + 1;
  }
  return parts.join(words.list);
}

/** The week's opening hours as one line of the reply, in the language of the customer. */
export function renderSchedule(schedule: CsSchedule, language: ReplyLanguage): string {
  const words = WORDS[language];

  // Map keeps insertion order, so the groups come out ordered by their first weekday.
  const groups = new Map<string, number[]>();
  schedule.forEach((hours, day) => {
    if (hours === null) return;
    const text = `${clock(hours.openMinutes)}–${clock(hours.closeMinutes)} WIB`;
    const days = groups.get(text);
    if (days) days.push(day);
    else groups.set(text, [day]);
  });

  if (groups.size === 1) {
    const [[hours, days]] = [...groups] as [[string, number[]]];
    return `${hours}${words.open}${describeDays(days, words)}${words.close}`;
  }
  return [...groups].map(([hours, days]) => `${describeDays(days, words)} ${hours}`).join(words.groups);
}

/** Replaces every {schedule} in the text; a text without it comes back as it is. */
export function fillSchedule(text: string, schedule: CsSchedule, language: ReplyLanguage): string {
  if (!text.includes(SCHEDULE_PLACEHOLDER)) return text;
  return text.split(SCHEDULE_PLACEHOLDER).join(renderSchedule(schedule, language));
}
