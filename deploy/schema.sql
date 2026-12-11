-- ============================================================================
-- schema.sql - Maxco Chat CS database structure
-- Server : MySQL 8.0 (also runs on MariaDB 10.4+)
-- Creates: database `maxco_chat_im`, its 7 tables, and the reference rows the
--          app needs (content types, chat categories, config).
-- Run    : mysql -h <host> -u <user> -p < schema.sql
--          Run it on a server that does not have these tables yet: it never
--          drops anything, so it stops with "Table ... already exists" there.
-- Column meanings and rules for importing data: DATABASE.md
-- ============================================================================

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

CREATE DATABASE /*!32312 IF NOT EXISTS*/ `maxco_chat_im` /*!40100 DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci */;

USE `maxco_chat_im`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `list_chat_admin_history` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `chat_id` bigint NOT NULL,
  `admin_id` varchar(100) COLLATE utf8mb4_general_ci NOT NULL,
  `assigned_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `unassigned_at` timestamp NULL DEFAULT NULL,
  `redirect_to_department_id` int DEFAULT NULL,
  `redirect_date` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `fk_history_chat` (`chat_id`),
  CONSTRAINT `fk_history_chat` FOREIGN KEY (`chat_id`) REFERENCES `list_chats` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `list_chat_category` (
  `category_id` int NOT NULL AUTO_INCREMENT,
  `category_name` varchar(100) COLLATE utf8mb4_general_ci NOT NULL,
  PRIMARY KEY (`category_id`)
) ENGINE=InnoDB AUTO_INCREMENT=4 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `list_chat_config` (
  `config_key` varchar(100) COLLATE utf8mb4_general_ci NOT NULL,
  `config_value` varchar(255) COLLATE utf8mb4_general_ci NOT NULL,
  `description` varchar(255) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`config_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `list_chats` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `chat_ticket` varchar(50) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `category_id` int NOT NULL,
  `user_id` varchar(100) COLLATE utf8mb4_general_ci NOT NULL,
  `user_name` varchar(100) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `user_referrer_id` varchar(100) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `user_referrer_name` varchar(100) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `admin_id` varchar(100) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `admin_name` varchar(100) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `status` enum('pending','active','closed') COLLATE utf8mb4_general_ci DEFAULT 'pending',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `closed_at` timestamp NULL DEFAULT NULL,
  `department_id` int DEFAULT NULL,
  `sales_chat_key` varchar(100) COLLATE utf8mb4_general_ci GENERATED ALWAYS AS ((case when ((`category_id` = 3) and (`status` = _utf8mb4'active')) then `user_id` else NULL end)) STORED,
  `user_country_code` varchar(10) COLLATE utf8mb4_general_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_list_chats_sales_chat` (`sales_chat_key`),
  KEY `FK_list_chats_list_chat_category` (`category_id`),
  KEY `idx_list_chats_user_id` (`user_id`),
  CONSTRAINT `FK_list_chats_list_chat_category` FOREIGN KEY (`category_id`) REFERENCES `list_chat_category` (`category_id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=46 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `list_content_type` (
  `content_type_id` int NOT NULL AUTO_INCREMENT,
  `content_type_name` varchar(100) COLLATE utf8mb4_general_ci NOT NULL,
  PRIMARY KEY (`content_type_id`)
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `list_messages` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `chat_id` bigint NOT NULL,
  `sender_type` enum('user','admin','system') COLLATE utf8mb4_general_ci NOT NULL,
  `sender_id` varchar(100) COLLATE utf8mb4_general_ci NOT NULL,
  `sender_name` varchar(100) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `message` text COLLATE utf8mb4_general_ci,
  `content_url` text COLLATE utf8mb4_general_ci,
  `content_type` int DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `read_at` timestamp NULL DEFAULT NULL,
  `metadata` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin,
  PRIMARY KEY (`id`),
  KEY `fk_message_chat` (`chat_id`),
  KEY `FK_list_messages_list_content_type` (`content_type`),
  KEY `idx_list_messages_chat_created` (`chat_id`,`created_at`,`id`),
  CONSTRAINT `FK_list_messages_list_content_type` FOREIGN KEY (`content_type`) REFERENCES `list_content_type` (`content_type_id`) ON UPDATE CASCADE,
  CONSTRAINT `fk_message_chat` FOREIGN KEY (`chat_id`) REFERENCES `list_chats` (`id`),
  CONSTRAINT `list_messages_chk_1` CHECK (json_valid(`metadata`))
) ENGINE=InnoDB AUTO_INCREMENT=211 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `list_user_devices` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` varchar(100) COLLATE utf8mb4_general_ci NOT NULL,
  `fcm_token` varchar(1024) COLLATE utf8mb4_general_ci NOT NULL,
  `platform` varchar(20) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'android',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_list_user_devices_user` (`user_id`),
  KEY `idx_list_user_devices_token` (`fcm_token`(191))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;


/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

LOCK TABLES `list_content_type` WRITE;
/*!40000 ALTER TABLE `list_content_type` DISABLE KEYS */;
INSERT INTO `list_content_type` (`content_type_id`, `content_type_name`) VALUES (1,'Text');
INSERT INTO `list_content_type` (`content_type_id`, `content_type_name`) VALUES (2,'File');
/*!40000 ALTER TABLE `list_content_type` ENABLE KEYS */;
UNLOCK TABLES;

LOCK TABLES `list_chat_category` WRITE;
/*!40000 ALTER TABLE `list_chat_category` DISABLE KEYS */;
INSERT INTO `list_chat_category` (`category_id`, `category_name`) VALUES (1,'Customer Service');
INSERT INTO `list_chat_category` (`category_id`, `category_name`) VALUES (2,'Announcement');
INSERT INTO `list_chat_category` (`category_id`, `category_name`) VALUES (3,'Inside Sales');
/*!40000 ALTER TABLE `list_chat_category` ENABLE KEYS */;
UNLOCK TABLES;

LOCK TABLES `list_chat_config` WRITE;
/*!40000 ALTER TABLE `list_chat_config` DISABLE KEYS */;
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('auto_close_message','Hi {name}, since we haven\'t received a reply from you in the last {minutes} minutes, this chat will now be closed. Please contact us again if you have any further questions.','Automated message when a chat closes automatically. {name} = user name, {minutes} = auto_close_minutes');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('auto_close_message_id_id','Halo {name}, karena kami belum menerima balasan dari Anda dalam {minutes} menit terakhir, chat ini akan kami tutup. Silakan hubungi kami kembali jika ada pertanyaan lain.','Automated close message for country code id_ID. {name} = user name, {minutes} = auto_close_minutes. Empty = auto_close_message');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('auto_close_message_zh_cn','{name}，您好！由于我们在过去 {minutes} 分钟内未收到您的回复，此聊天将被关闭。如有其他问题，欢迎随时再次联系我们。','Automated close message for country code zh_CN. {name} = user name, {minutes} = auto_close_minutes. Empty = auto_close_message');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('auto_close_message_zh_hk','{name}，您好！由於我們在過去 {minutes} 分鐘內未收到您的回覆，此對話將會關閉。如有其他問題，歡迎隨時再次聯絡我們。','Automated close message for country code zh_HK. {name} = user name, {minutes} = auto_close_minutes. Empty = auto_close_message');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('auto_close_minutes','10','Minutes without a user reply after an admin message before a Customer Support chat closes automatically. 0 = off');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('cs_close_time','23:00','Customer Support closes, WIB, HH:MM');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('cs_hours_1','08:00-23:00','Customer Support hours on Monday, WIB: HH:MM-HH:MM, or closed');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('cs_hours_2','08:00-23:00','Customer Support hours on Tuesday, WIB: HH:MM-HH:MM, or closed');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('cs_hours_3','08:00-23:00','Customer Support hours on Wednesday, WIB: HH:MM-HH:MM, or closed');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('cs_hours_4','08:00-23:00','Customer Support hours on Thursday, WIB: HH:MM-HH:MM, or closed');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('cs_hours_5','08:00-23:00','Customer Support hours on Friday, WIB: HH:MM-HH:MM, or closed');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('cs_hours_6','closed','Customer Support hours on Saturday, WIB: HH:MM-HH:MM, or closed');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('cs_hours_7','closed','Customer Support hours on Sunday, WIB: HH:MM-HH:MM, or closed');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('cs_open_days','1,2,3,4,5','Days Customer Support is open, ISO weekdays: 1 = Monday ... 7 = Sunday');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('cs_open_time','08:00','Customer Support opens, WIB, HH:MM');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('max_waiting_minutes','120','Waiting threshold in minutes before an active chat moves to the waiting list');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('off_hours_reply_enabled','1','Automatic reply to a customer who writes to Customer Support outside CS hours: 1 = on, anything else = off');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('off_hours_reply_message','Halo, terima kasih telah menghubungi Customer Support Maxco Futures. Layanan kami tersedia {schedule}. Saat ini di luar jam operasional — pesan Anda akan dibalas pada jam kerja berikutnya.','Automatic reply to every customer message in a Customer Support chat outside CS hours. {schedule} is replaced by the CS hours (cs_hours_1 ... cs_hours_7); a text without it states its own hours');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('off_hours_reply_message_en_us','Hello, thank you for contacting Maxco Futures Customer Support. Our service is available {schedule}. We are currently outside operating hours — your message will be answered during the next working hours.','Off-hours reply for country code en_US and for chats without a known code. {schedule} is replaced by the CS hours (cs_hours_1 ... cs_hours_7); a text without it states its own hours');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('off_hours_reply_message_zh_cn','您好，感谢您联系 Maxco Futures 客服。我们的服务时间为 {schedule}。目前为非工作时间，您的消息将在下一个工作时间得到回复。','Off-hours reply for country code zh_CN. {schedule} is replaced by the CS hours (cs_hours_1 ... cs_hours_7); a text without it states its own hours. Empty = off_hours_reply_message_en_us');
INSERT INTO `list_chat_config` (`config_key`, `config_value`, `description`) VALUES ('off_hours_reply_message_zh_hk','您好，感謝您聯絡 Maxco Futures 客戶服務。我們的服務時間為 {schedule}。現在為非辦公時間，您的訊息將於下一個辦公時間獲得回覆。','Off-hours reply for country code zh_HK. {schedule} is replaced by the CS hours (cs_hours_1 ... cs_hours_7); a text without it states its own hours. Empty = off_hours_reply_message_en_us');
/*!40000 ALTER TABLE `list_chat_config` ENABLE KEYS */;
UNLOCK TABLES;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

