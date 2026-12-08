/**
 * Settings and text of the automatic close of idle Customer Support chats.
 * Pure helpers: no database, no socket (see services/autoCloseService.ts).
 */

import { FALLBACK_REPLY_LANGUAGE, type ReplyLanguage } from "./replyLanguage.js";

/** Same text as the `auto_close_message` row seeded by dbchanges_202611181400. */
export const DEFAULT_AUTO_CLOSE_MESSAGE =
  "Hi {name}, since we haven't received a reply from you in the last {minutes} minutes, this chat will now be closed. Please contact us again if you have any further questions.";

/**
 * A chat is only closed while its last admin message is at most
 * `auto_close_minutes + AUTO_CLOSE_WINDOW_MINUTES` old. Older chats (the
 * backlog present when the feature is turned on, or chats left over after a
 * long downtime) are left for CS instead of all receiving a "no reply in the
 * last N minutes" message that is not true for them.
 */
export const AUTO_CLOSE_WINDOW_MINUTES = 60;

export const SYSTEM_SENDER_ID = "system";
export const SYSTEM_SENDER_NAME = "Maxco Customer Support";

/** `auto_close_minutes` config value -> whole minutes; anything not > 0 is 0 (off). */
export function parseAutoCloseMinutes(raw: unknown): number {
  if (raw === null || raw === undefined || raw === "") return 0;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/** The list_chat_config row holding the close message of each country code. */
export const AUTO_CLOSE_MESSAGE_KEYS: Record<ReplyLanguage, string> = {
  en_US: "auto_close_message",
  id_ID: "auto_close_message_id_id",
  zh_CN: "auto_close_message_zh_cn",
  zh_HK: "auto_close_message_zh_hk",
};

/** Same texts as the rows seeded by dbchanges_202611181400 (en_US) and dbchanges_202612081000. */
export const DEFAULT_AUTO_CLOSE_MESSAGES: Record<ReplyLanguage, string> = {
  en_US: DEFAULT_AUTO_CLOSE_MESSAGE,
  id_ID: "Halo {name}, karena kami belum menerima balasan dari Anda dalam {minutes} menit terakhir, chat ini akan kami tutup. Silakan hubungi kami kembali jika ada pertanyaan lain.",
  zh_CN: "{name}，您好！由于我们在过去 {minutes} 分钟内未收到您的回复，此聊天将被关闭。如有其他问题，欢迎随时再次联系我们。",
  zh_HK: "{name}，您好！由於我們在過去 {minutes} 分鐘內未收到您的回覆，此對話將會關閉。如有其他問題，歡迎隨時再次聯絡我們。",
};

/** Stands in for `{name}` when the chat has no user name. */
const NAME_FALLBACK: Record<ReplyLanguage, string> = {
  en_US: "there",
  id_ID: "Bapak/Ibu",
  zh_CN: "尊敬的客户",
  zh_HK: "尊貴的客戶",
};

/**
 * Fills every `{name}` and `{minutes}`. Without a name, `{name}` becomes a
 * greeting in the text's language ("there" for English or an unknown one).
 */
export function renderAutoCloseMessage(
  template: string,
  values: { name: string | null | undefined; minutes: number; language?: ReplyLanguage | null },
): string {
  const name = values.name?.trim() || NAME_FALLBACK[values.language ?? FALLBACK_REPLY_LANGUAGE];
  return template.replaceAll("{name}", name).replaceAll("{minutes}", String(values.minutes));
}
