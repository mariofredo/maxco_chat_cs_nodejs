-- ============================================================================
-- 13_dbchanges_202612071000.sql - Customer Support hours + automatic reply outside them
-- Applies to: ANY database that ran 01_schema.sql .. 12_dbchanges_*.sql
-- (for an existing handover, run sql/dbchanges_202612071000.sql instead).
-- New deployments: no manual run needed - docker-entrypoint-initdb.d applies
-- 01 -> 13 in order.
-- Idempotent: safe to run more than once. INSERT IGNORE never overwrites a
-- value already set.
--
-- What it does:
--   1) adds five settings to list_chat_config. A customer who writes to Customer
--      Support while it is closed gets off_hours_reply_message after every
--      message they write (stored as a 'system' message, metadata {"type":"off_hours"}):
--        off_hours_reply_enabled - 1 (on; anything else = off)
--        cs_open_time            - 08:00 (WIB, HH:MM)
--        cs_close_time           - 23:00 (WIB, HH:MM)
--        cs_open_days            - 1,2,3,4,5 (ISO weekdays, 1 = Monday)
--        off_hours_reply_message - the reply; it states the hours, so change it
--                                  when the hours change
--   2) prints how many of the five exist (expected: 5).
--
-- The app and the CRM must show every 'system' message, whatever its
-- metadata.type. The switch is read on every message (no restart needed).
-- A database that already has the switch keeps its value; to turn the reply
-- on there (or off, with '0'):
--   UPDATE list_chat_config SET config_value = '1'
--   WHERE config_key = 'off_hours_reply_enabled';
-- ============================================================================
USE `maxco_chat_im`;
SET NAMES utf8mb4;

-- 1) Settings.
INSERT IGNORE INTO `list_chat_config` (`config_key`, `config_value`, `description`)
VALUES
  ('off_hours_reply_enabled', '1',
   'Automatic reply to a customer who writes to Customer Support outside CS hours: 1 = on, anything else = off'),
  ('cs_open_time', '08:00',
   'Customer Support opens, WIB, HH:MM'),
  ('cs_close_time', '23:00',
   'Customer Support closes, WIB, HH:MM'),
  ('cs_open_days', '1,2,3,4,5',
   'Days Customer Support is open, ISO weekdays: 1 = Monday ... 7 = Sunday'),
  ('off_hours_reply_message',
   'Halo, terima kasih telah menghubungi Customer Support Maxco Futures. Layanan kami tersedia 08.00–23.00 WIB (Senin–Jumat). Saat ini di luar jam operasional — pesan Anda akan dibalas pada jam kerja berikutnya.',
   'Automatic reply to every customer message in a Customer Support chat outside CS hours. It states the hours: change it when the hours change');

-- 2) Result. Expected: off_hours_settings = 5.
SELECT COUNT(*) AS off_hours_settings FROM list_chat_config
WHERE config_key IN ('off_hours_reply_enabled', 'cs_open_time', 'cs_close_time',
                     'cs_open_days', 'off_hours_reply_message');
