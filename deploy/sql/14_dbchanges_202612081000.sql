-- ============================================================================
-- 14_dbchanges_202612081000.sql - Automatic replies in the customer's language
-- Applies to: ANY database that ran 01_schema.sql .. 13_dbchanges_*.sql
-- (for an existing handover, run sql/dbchanges_202612081000.sql instead).
-- New deployments: no manual run needed - docker-entrypoint-initdb.d applies
-- 01 -> 14 in order.
-- Idempotent: safe to run more than once. It deletes nothing, and INSERT
-- IGNORE never overwrites a value already set.
--
-- What it does:
--   1) adds the column list_chats.user_country_code (VARCHAR(10), NULL), only
--      when it is missing. The app sends the customer's country code (id_ID,
--      en_US, zh_CN or zh_HK) with each message; the server keeps the latest
--      one on the chat,
--   2) adds six settings to list_chat_config. With the two existing texts,
--      each automatic reply has one text per country code:
--        close message (auto-close)       off-hours reply
--        en_US auto_close_message         off_hours_reply_message_en_us
--        id_ID auto_close_message_id_id   off_hours_reply_message
--        zh_CN auto_close_message_zh_cn   off_hours_reply_message_zh_cn
--        zh_HK auto_close_message_zh_hk   off_hours_reply_message_zh_hk
--      A chat without a known code (an app that does not send it yet) gets the
--      en_US text, and so does a code whose text is empty. The off-hours
--      replies state the hours: change all four when the hours change,
--   3) prints the resulting state (expected: 1, 6).
-- ============================================================================
USE `maxco_chat_im`;
SET NAMES utf8mb4;

-- 1) list_chats.user_country_code.
SET @missing := (
  SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'list_chats'
    AND COLUMN_NAME = 'user_country_code');
SET @s := IF(@missing,
  'ALTER TABLE list_chats ADD COLUMN user_country_code VARCHAR(10) NULL DEFAULT NULL',
  'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2) Settings.
INSERT IGNORE INTO `list_chat_config` (`config_key`, `config_value`, `description`)
VALUES
  ('auto_close_message_id_id',
   'Halo {name}, karena kami belum menerima balasan dari Anda dalam {minutes} menit terakhir, chat ini akan kami tutup. Silakan hubungi kami kembali jika ada pertanyaan lain.',
   'Automated close message for country code id_ID. {name} = user name, {minutes} = auto_close_minutes. Empty = auto_close_message'),
  ('auto_close_message_zh_cn',
   '{name}，您好！由于我们在过去 {minutes} 分钟内未收到您的回复，此聊天将被关闭。如有其他问题，欢迎随时再次联系我们。',
   'Automated close message for country code zh_CN. {name} = user name, {minutes} = auto_close_minutes. Empty = auto_close_message'),
  ('auto_close_message_zh_hk',
   '{name}，您好！由於我們在過去 {minutes} 分鐘內未收到您的回覆，此對話將會關閉。如有其他問題，歡迎隨時再次聯絡我們。',
   'Automated close message for country code zh_HK. {name} = user name, {minutes} = auto_close_minutes. Empty = auto_close_message'),
  ('off_hours_reply_message_en_us',
   'Hello, thank you for contacting Maxco Futures Customer Support. Our service is available 08.00–23.00 WIB (Monday–Friday). We are currently outside operating hours — your message will be answered during the next working hours.',
   'Off-hours reply for country code en_US and for chats without a known code. It states the hours: change it when the hours change'),
  ('off_hours_reply_message_zh_cn',
   '您好，感谢您联系 Maxco Futures 客服。我们的服务时间为 08.00–23.00 WIB（周一至周五）。目前为非工作时间，您的消息将在下一个工作时间得到回复。',
   'Off-hours reply for country code zh_CN. It states the hours: change it when the hours change. Empty = off_hours_reply_message_en_us'),
  ('off_hours_reply_message_zh_hk',
   '您好，感謝您聯絡 Maxco Futures 客戶服務。我們的服務時間為 08.00–23.00 WIB（星期一至星期五）。現在為非辦公時間，您的訊息將於下一個辦公時間獲得回覆。',
   'Off-hours reply for country code zh_HK. It states the hours: change it when the hours change. Empty = off_hours_reply_message_en_us');

-- 3) Result. Expected: user_country_code_column = 1, reply_language_settings = 6.
SELECT
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'list_chats'
      AND COLUMN_NAME = 'user_country_code') AS user_country_code_column,
  (SELECT COUNT(*) FROM list_chat_config
    WHERE config_key IN ('auto_close_message_id_id', 'auto_close_message_zh_cn', 'auto_close_message_zh_hk',
                         'off_hours_reply_message_en_us', 'off_hours_reply_message_zh_cn',
                         'off_hours_reply_message_zh_hk')) AS reply_language_settings;
