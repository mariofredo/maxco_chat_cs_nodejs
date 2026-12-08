/**
 * Language of the automatic replies (auto-close, off-hours), picked from the
 * customer's country code: the app sends one of id_ID, en_US, zh_CN, zh_HK
 * with each message and the server keeps the latest on the chat
 * (`list_chats.user_country_code`). Pure helpers: no database, no socket.
 */

/** The country codes the app sends; each has its own reply text. */
export const REPLY_LANGUAGES = ["id_ID", "en_US", "zh_CN", "zh_HK"] as const;
export type ReplyLanguage = (typeof REPLY_LANGUAGES)[number];

/** A text per code, plus the last resort when even English has no text. */
export type ReplyTexts = { default: string } & Partial<Record<ReplyLanguage, string | null>>;

/** The language of a chat without a known code. */
export const FALLBACK_REPLY_LANGUAGE: ReplyLanguage = "en_US";

/**
 * One of id_ID, en_US, zh_CN, zh_HK, written as listed. Any case and `-` for
 * `_` are accepted (zh-hk is zh_HK); anything else is null.
 */
export function replyLanguageFor(raw: unknown): ReplyLanguage | null {
  if (typeof raw !== "string") return null;
  const code = raw.trim().replace("-", "_").toLowerCase();
  return REPLY_LANGUAGES.find((language) => language.toLowerCase() === code) ?? null;
}

/**
 * The text for the customer's code; English when the code is unknown or its
 * text is empty; `default` when English is empty too. `language` says which
 * code's text was used (null: the default).
 */
export function pickReplyText(
  code: unknown,
  texts: ReplyTexts,
): { text: string; language: ReplyLanguage | null } {
  const wanted = replyLanguageFor(code) ?? FALLBACK_REPLY_LANGUAGE;
  for (const language of [wanted, FALLBACK_REPLY_LANGUAGE]) {
    const text = texts[language];
    if (text && text.trim()) return { text, language };
  }
  return { text: texts.default, language: null };
}
