import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { pool } from "../config/db.js";
import { getIO } from "../sockets/io.js";
import { SYSTEM_SENDER_ID, SYSTEM_SENDER_NAME } from "../utils/autoClose.js";
import {
  type CsHours,
  OFF_HOURS_MESSAGE_KEYS,
  OFF_HOURS_METADATA_TYPE,
  closedPeriodStart,
  isOffHoursReplyEnabled,
  parseCsHours,
} from "../utils/offHours.js";
import { CS_PUSH_TITLE } from "../utils/pushTitle.js";
import { REPLY_LANGUAGES, type ReplyLanguage, type ReplyTexts, pickReplyText } from "../utils/replyLanguage.js";
import { getChatById } from "./chatService.js";
import { sendChatPush } from "./pushService.js";

/**
 * `messages`: the reply per country code; `default` (used when even the
 * English text is empty) is the English text, or the Indonesian one without it.
 */
export type OffHoursSettings = { hours: CsHours; messages: ReplyTexts };

const CONFIG_KEYS = [
  "off_hours_reply_enabled",
  "cs_open_time",
  "cs_close_time",
  "cs_open_days",
  ...Object.values(OFF_HOURS_MESSAGE_KEYS),
];

/**
 * The off-hours reply settings from list_chat_config, read on every call so a
 * change applies without a restart. Null when the reply is switched off, and
 * (with a warning) when the hours are missing or invalid, when both the
 * English and the Indonesian text are empty, or the settings cannot be read.
 */
export async function readOffHoursSettings(): Promise<OffHoursSettings | null> {
  let config: Record<string, string>;
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT config_key, config_value FROM list_chat_config WHERE config_key IN (?)",
      [CONFIG_KEYS],
    );
    config = Object.fromEntries(
      rows.filter((row) => row.config_value !== null).map((row) => [row.config_key, String(row.config_value)]),
    );
  } catch (err) {
    console.warn("Failed to read the off-hours reply settings, no automatic reply this time.", err);
    return null;
  }

  if (!isOffHoursReplyEnabled(config.off_hours_reply_enabled)) return null;

  const hours = parseCsHours({ open: config.cs_open_time, close: config.cs_close_time, days: config.cs_open_days });
  if (!hours) {
    console.warn(
      "Off-hours reply is on but cs_open_time / cs_close_time / cs_open_days are missing or invalid: no automatic reply.",
    );
    return null;
  }
  const messages: Partial<Record<ReplyLanguage, string>> = {};
  for (const language of REPLY_LANGUAGES) {
    const text = config[OFF_HOURS_MESSAGE_KEYS[language]];
    if (text !== undefined) messages[language] = text;
  }
  const fallback = [messages.en_US, messages.id_ID].find((text) => text && text.trim());
  if (!fallback) {
    console.warn(
      "Off-hours reply is on but off_hours_reply_message_en_us and off_hours_reply_message are empty: no automatic reply.",
    );
    return null;
  }
  return { hours, messages: { default: fallback, ...messages } };
}

/** The fields of a stored message (the `sendMessage` result) this reply needs. */
export type OffHoursTrigger = {
  chat_id: number | string;
  sender_type: string;
  previous_chat_id: number | null;
  chat_data: {
    user_id: string;
    category_id?: number | string | null;
    user_country_code?: string | null;
  } | null;
};

/**
 * Answers a customer message in a Customer Support chat while CS is closed:
 * stores the automatic reply as a `system` message, sends it to the rooms the
 * customer's message went to and pushes it. Once per closed period per chat:
 * the check and the insert run under a lock on the chat row, so two messages
 * arriving together store one reply. True only when a reply was stored and sent.
 */
export async function sendOffHoursReply(
  msg: OffHoursTrigger,
  opts: { now?: Date; settings?: OffHoursSettings | null } = {},
): Promise<boolean> {
  if (msg.sender_type !== "user" || Number(msg.chat_data?.category_id) !== 1) return false;

  const settings = opts.settings === undefined ? await readOffHoursSettings() : opts.settings;
  if (!settings) return false;

  const periodStart = closedPeriodStart(settings.hours, opts.now ?? new Date());
  if (!periodStart) return false;

  const chatId = Number(msg.chat_id);
  const metadata = { type: OFF_HOURS_METADATA_TYPE };
  const { text } = pickReplyText(msg.chat_data?.user_country_code, settings.messages);
  let messageId: number;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // Lock first: the plain read below then sees a reply committed by a call
    // that held the lock before this one.
    const [locked] = await conn.query<RowDataPacket[]>("SELECT id FROM list_chats WHERE id = ? FOR UPDATE", [chatId]);
    if (locked.length === 0) {
      await conn.rollback();
      return false;
    }
    const [replied] = await conn.query<RowDataPacket[]>(
      `SELECT 1 FROM list_messages
       WHERE chat_id = ? AND sender_type = 'system'
         AND JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.type')) = ?
         AND created_at >= ?
       LIMIT 1`,
      [chatId, OFF_HOURS_METADATA_TYPE, periodStart],
    );
    if (replied.length > 0) {
      await conn.rollback();
      return false;
    }
    const [inserted] = await conn.query<ResultSetHeader>(
      `INSERT INTO list_messages
         (chat_id, sender_id, sender_type, sender_name, message, content_type, content_url, metadata, created_at)
       VALUES (?, ?, 'system', ?, ?, 1, NULL, ?, NOW())`,
      [chatId, SYSTEM_SENDER_ID, SYSTEM_SENDER_NAME, text, JSON.stringify(metadata)],
    );
    messageId = inserted.insertId;
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  const chatData = await getChatById(String(chatId));
  const userId = chatData?.user_id ?? msg.chat_data?.user_id;
  const io = getIO();
  const rooms =
    msg.previous_chat_id !== null && userId ? io.to(`chat_${chatId}`).to(`user_${userId}`) : io.to(`chat_${chatId}`);
  rooms.emit("new_message", {
    id: messageId,
    chat_id: chatId,
    sender_id: SYSTEM_SENDER_ID,
    sender_type: "system",
    sender_name: SYSTEM_SENDER_NAME,
    content_type: 1,
    message: text,
    content_url: null,
    metadata,
    created_at: new Date(),
    is_just_assigned: false,
    chat_data: chatData,
    previous_chat_id: null,
    is_new_ticket: false,
  });

  if (userId) {
    void sendChatPush({
      userId: String(userId),
      chatId: String(chatId),
      title: CS_PUSH_TITLE,
      body: text,
    });
  }
  return true;
}
