// The off-hours reply's texts and settings, and the reader of the old
// Customer Support hours rows (cs_open_time, cs_close_time, cs_open_days). The
// weekly schedule and the open/closed check, in WIB, are in csSchedule.ts.

import type { ReplyLanguage } from "./replyLanguage.js";

export const OFF_HOURS_METADATA_TYPE = "off_hours";

export const DEFAULT_OFF_HOURS_MESSAGE =
  "Halo, terima kasih telah menghubungi Customer Support Maxco Futures. Layanan kami tersedia 08.00–23.00 WIB (Senin–Jumat). Saat ini di luar jam operasional — pesan Anda akan dibalas pada jam kerja berikutnya.";

/** The list_chat_config row holding the off-hours reply of each country code. */
export const OFF_HOURS_MESSAGE_KEYS: Record<ReplyLanguage, string> = {
  id_ID: "off_hours_reply_message",
  en_US: "off_hours_reply_message_en_us",
  zh_CN: "off_hours_reply_message_zh_cn",
  zh_HK: "off_hours_reply_message_zh_hk",
};

/** Same texts as the rows seeded by dbchanges_202612071000 (id_ID) and dbchanges_202612081000. */
export const DEFAULT_OFF_HOURS_MESSAGES: Record<ReplyLanguage, string> = {
  id_ID: DEFAULT_OFF_HOURS_MESSAGE,
  en_US: "Hello, thank you for contacting Maxco Futures Customer Support. Our service is available 08.00–23.00 WIB (Monday–Friday). We are currently outside operating hours — your message will be answered during the next working hours.",
  zh_CN: "您好，感谢您联系 Maxco Futures 客服。我们的服务时间为 08.00–23.00 WIB（周一至周五）。目前为非工作时间，您的消息将在下一个工作时间得到回复。",
  zh_HK: "您好，感謝您聯絡 Maxco Futures 客戶服務。我們的服務時間為 08.00–23.00 WIB（星期一至星期五）。現在為非辦公時間，您的訊息將於下一個辦公時間獲得回覆。",
};

/** Minutes after midnight WIB; ISO weekdays (1 = Monday ... 7 = Sunday), sorted, unique. */
export type CsHours = { openMinutes: number; closeMinutes: number; openDays: number[] };

function parseTime(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const match = /^(\d{2}):(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function parseDays(raw: unknown): number[] | null {
  if (typeof raw !== "string") return null;
  const days = new Set<number>();
  for (const part of raw.split(",")) {
    const text = part.trim();
    if (!/^\d+$/.test(text)) return null;
    const day = Number(text);
    if (day < 1 || day > 7) return null;
    days.add(day);
  }
  return [...days].sort((a, b) => a - b);
}

/** Reads the hours settings; null when any of them is missing or invalid. */
export function parseCsHours(raw: { open?: unknown; close?: unknown; days?: unknown }): CsHours | null {
  const openMinutes = parseTime(raw.open);
  const closeMinutes = parseTime(raw.close);
  const openDays = parseDays(raw.days);
  if (openMinutes === null || closeMinutes === null || openDays === null) return null;
  if (openMinutes >= closeMinutes) return null;
  return { openMinutes, closeMinutes, openDays };
}

/** The switch is on only for "1". */
export function isOffHoursReplyEnabled(raw: unknown): boolean {
  return typeof raw === "string" && raw.trim() === "1";
}
