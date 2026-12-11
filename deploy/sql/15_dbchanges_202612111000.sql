-- ============================================================================
-- 15_dbchanges_202612111000.sql - Customer Support hours per weekday, set from the CRM
-- Applies to: ANY database that ran 01_schema.sql .. 14_dbchanges_*.sql
-- (for an existing handover, run sql/dbchanges_202612111000.sql instead).
-- New deployments: no manual run needed - docker-entrypoint-initdb.d applies
-- 01 -> 15 in order.
-- Idempotent: safe to run more than once. It deletes nothing, INSERT IGNORE
-- never overwrites a value already set (by the CRM or by SQL), and a text or a
-- description is changed only while it still equals the shipped one.
--
-- What it does:
--   1) adds seven settings to list_chat_config, one per weekday, written like
--      cs_hours_1 = 08:00-23:00 (1 = Monday ... 7 = Sunday, WIB) or
--      cs_hours_3 = closed. They are seeded from the three rows that held the
--      hours until now (cs_open_time, cs_close_time, cs_open_days): a weekday in
--      cs_open_days gets <open>-<close>, the others get closed. The CRM reads and
--      saves these seven rows, and the three old rows stay but are no longer read,
--   2) changes the four off-hours reply texts (off_hours_reply_message and its
--      _en_us, _zh_cn, _zh_hk versions) so that their fixed hours become the
--      placeholder {schedule}, which the server fills with the week's hours
--      in the customer's language. Only a text that still equals the shipped
--      one is changed, and a text edited by hand is left as it is,
--   3) moves the descriptions of those four rows to match: where one says to
--      change the text when the hours change, it explains {schedule} instead.
--      Only a description that still equals the shipped one is changed, and
--      only while its text has {schedule},
--   4) prints the resulting state (expected: 7, 4).
--
-- Run it only when the image is maxco-chat-cs 1.1.5 or later: an older image
-- would send the text with {schedule} as it stands.
-- ============================================================================
USE `maxco_chat_im`;
SET NAMES utf8mb4;

-- 1) The seven weekday rows, from the three rows that held the hours so far.
--    An old row that is missing counts as its shipped value (08:00, 23:00,
--    1,2,3,4,5). Spaces around a time and inside the day list are ignored. A
--    value that cannot be read is copied as it is: the week then stays
--    unreadable and no reply is sent, as before.
SET @cs_open := TRIM(COALESCE(
  (SELECT config_value FROM list_chat_config WHERE config_key = 'cs_open_time'), '08:00'));
SET @cs_close := TRIM(COALESCE(
  (SELECT config_value FROM list_chat_config WHERE config_key = 'cs_close_time'), '23:00'));
SET @cs_days := REPLACE(COALESCE(
  (SELECT config_value FROM list_chat_config WHERE config_key = 'cs_open_days'), '1,2,3,4,5'), ' ', '');

INSERT IGNORE INTO `list_chat_config` (`config_key`, `config_value`, `description`)
SELECT CONCAT('cs_hours_', d.n),
       CASE WHEN FIND_IN_SET(d.n, @cs_days) > 0 THEN CONCAT(@cs_open, '-', @cs_close) ELSE 'closed' END,
       CONCAT('Customer Support hours on ',
              ELT(d.n, 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'),
              ', WIB: HH:MM-HH:MM, or closed')
FROM (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
      UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7) d;

-- 2) The four reply texts: the fixed hours become {schedule}, only while the
--    text is still exactly the shipped one (compared byte for byte, so a
--    change of letter case or a trailing space counts as an edit). A text
--    someone edited is left alone and keeps its own hours.
UPDATE `list_chat_config`
SET `config_value` = 'Halo, terima kasih telah menghubungi Customer Support Maxco Futures. Layanan kami tersedia {schedule}. Saat ini di luar jam operasional — pesan Anda akan dibalas pada jam kerja berikutnya.'
WHERE `config_key` = 'off_hours_reply_message'
  AND `config_value` = CAST('Halo, terima kasih telah menghubungi Customer Support Maxco Futures. Layanan kami tersedia 08.00–23.00 WIB (Senin–Jumat). Saat ini di luar jam operasional — pesan Anda akan dibalas pada jam kerja berikutnya.' AS BINARY);

UPDATE `list_chat_config`
SET `config_value` = 'Hello, thank you for contacting Maxco Futures Customer Support. Our service is available {schedule}. We are currently outside operating hours — your message will be answered during the next working hours.'
WHERE `config_key` = 'off_hours_reply_message_en_us'
  AND `config_value` = CAST('Hello, thank you for contacting Maxco Futures Customer Support. Our service is available 08.00–23.00 WIB (Monday–Friday). We are currently outside operating hours — your message will be answered during the next working hours.' AS BINARY);

UPDATE `list_chat_config`
SET `config_value` = '您好，感谢您联系 Maxco Futures 客服。我们的服务时间为 {schedule}。目前为非工作时间，您的消息将在下一个工作时间得到回复。'
WHERE `config_key` = 'off_hours_reply_message_zh_cn'
  AND `config_value` = CAST('您好，感谢您联系 Maxco Futures 客服。我们的服务时间为 08.00–23.00 WIB（周一至周五）。目前为非工作时间，您的消息将在下一个工作时间得到回复。' AS BINARY);

UPDATE `list_chat_config`
SET `config_value` = '您好，感謝您聯絡 Maxco Futures 客戶服務。我們的服務時間為 {schedule}。現在為非辦公時間，您的訊息將於下一個辦公時間獲得回覆。'
WHERE `config_key` = 'off_hours_reply_message_zh_hk'
  AND `config_value` = CAST('您好，感謝您聯絡 Maxco Futures 客戶服務。我們的服務時間為 08.00–23.00 WIB（星期一至星期五）。現在為非辦公時間，您的訊息將於下一個辦公時間獲得回覆。' AS BINARY);

-- 3) The descriptions of those four rows follow their texts: the sentence that
--    says to change the text when the hours change becomes the one that
--    explains {schedule}. Only a description that still equals the shipped one
--    (byte for byte), and only while its text has {schedule}: a text someone
--    edited to state its own hours keeps the description that is still true.
UPDATE `list_chat_config`
SET `description` = 'Automatic reply to every customer message in a Customer Support chat outside CS hours. {schedule} is replaced by the CS hours (cs_hours_1 ... cs_hours_7); a text without it states its own hours'
WHERE `config_key` = 'off_hours_reply_message'
  AND `description` = CAST('Automatic reply to every customer message in a Customer Support chat outside CS hours. It states the hours: change it when the hours change' AS BINARY)
  AND `config_value` LIKE '%{schedule}%';

UPDATE `list_chat_config`
SET `description` = 'Off-hours reply for country code en_US and for chats without a known code. {schedule} is replaced by the CS hours (cs_hours_1 ... cs_hours_7); a text without it states its own hours'
WHERE `config_key` = 'off_hours_reply_message_en_us'
  AND `description` = CAST('Off-hours reply for country code en_US and for chats without a known code. It states the hours: change it when the hours change' AS BINARY)
  AND `config_value` LIKE '%{schedule}%';

UPDATE `list_chat_config`
SET `description` = 'Off-hours reply for country code zh_CN. {schedule} is replaced by the CS hours (cs_hours_1 ... cs_hours_7); a text without it states its own hours. Empty = off_hours_reply_message_en_us'
WHERE `config_key` = 'off_hours_reply_message_zh_cn'
  AND `description` = CAST('Off-hours reply for country code zh_CN. It states the hours: change it when the hours change. Empty = off_hours_reply_message_en_us' AS BINARY)
  AND `config_value` LIKE '%{schedule}%';

UPDATE `list_chat_config`
SET `description` = 'Off-hours reply for country code zh_HK. {schedule} is replaced by the CS hours (cs_hours_1 ... cs_hours_7); a text without it states its own hours. Empty = off_hours_reply_message_en_us'
WHERE `config_key` = 'off_hours_reply_message_zh_hk'
  AND `description` = CAST('Off-hours reply for country code zh_HK. It states the hours: change it when the hours change. Empty = off_hours_reply_message_en_us' AS BINARY)
  AND `config_value` LIKE '%{schedule}%';

-- 4) Result. Expected on a database at the shipped values: cs_hours_rows = 7,
--    schedule_texts = 4 (lower when a reply text was edited by hand).
SELECT
  (SELECT COUNT(*) FROM list_chat_config
    WHERE config_key IN ('cs_hours_1', 'cs_hours_2', 'cs_hours_3', 'cs_hours_4',
                         'cs_hours_5', 'cs_hours_6', 'cs_hours_7')) AS cs_hours_rows,
  (SELECT COUNT(*) FROM list_chat_config
    WHERE config_key IN ('off_hours_reply_message', 'off_hours_reply_message_en_us',
                         'off_hours_reply_message_zh_cn', 'off_hours_reply_message_zh_hk')
      AND config_value LIKE '%{schedule}%') AS schedule_texts;
