-- MySQL dump 10.13  Distrib 8.0.45, for Linux (x86_64)
--
-- Host: localhost    Database: cctv_db
-- ------------------------------------------------------
-- Server version	8.0.45-0ubuntu0.24.04.1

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

--
-- Table structure for table `users`
--

DROP TABLE IF EXISTS `users`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `users` (
  `id` int NOT NULL AUTO_INCREMENT,
  `username` varchar(255) NOT NULL,
  `password_hash` varchar(255) NOT NULL,
  `security_question` varchar(255) NOT NULL,
  `security_answer_hash` varchar(255) NOT NULL,
  `streams` text,
  `is_admin` tinyint(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `username` (`username`)
) ENGINE=InnoDB AUTO_INCREMENT=4 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `users`
--

LOCK TABLES `users` WRITE;
/*!40000 ALTER TABLE `users` DISABLE KEYS */;
INSERT INTO `users` (`id`,`username`,`password_hash`,`security_question`,`security_answer_hash`,`streams`) VALUES (1,'rgurler','$2a$10$Dj7TWmerq3LIj9M0DS4fXOjLu0X./k4GtypeT.1oBICH.OVhTDr8i','Annenizin kızlık soyadı nedir?','$2a$10$uIgORZ8acj7P33.1lUoc/u/K7t.UehoOLoioyiWh/ut6no9HN4GuG','[]'),(2,'aczdd','$2a$10$bKIX0ffF4Vb.1NmV3Iq1OORvKM/Z7F5rEI7nfBSRTfm42/52yg0cK','Annenizin kızlık soyadı nedir?','$2a$10$pBthF5YJ.HVLfgbTvNm96euji9wAiqipXSvLrlqnifw10WbUCic7u','[{\"id\":\"nmY9i63t6qo\",\"name\":\"A Haber\",\"type\":\"youtube\",\"url\":\"https://www.youtube.com/watch?v=nmY9i63t6qo\"},{\"id\":\"8uNelFh0oz4\",\"name\":\"Halktv\",\"type\":\"youtube\",\"url\":\"https://www.youtube.com/watch?v=8uNelFh0oz4\"},{\"id\":\"6N8_r2uwLEc\",\"name\":\"Cnn TÜRK\",\"type\":\"youtube\",\"url\":\"https://www.youtube.com/watch?v=6N8_r2uwLEc\"},{\"id\":\"ztmY_cCtUl0\",\"name\":\"SZC\",\"type\":\"youtube\",\"url\":\"https://www.youtube.com/watch?v=ztmY_cCtUl0\"},{\"id\":\"aHR0cHM6Ly90di10\",\"name\":\"TRT Haber\",\"type\":\"hls\",\"url\":\"https://tv-trthaber.medya.trt.com.tr/master.m3u8\"},{\"id\":\"aHR0cHM6Ly9jaW5l\",\"name\":\"HaberTÜRK\",\"type\":\"hls\",\"url\":\"https://ciner.daioncdn.net/haberturktv/haberturktv.m3u8?app=c98ab0b0-50cc-495b-bb37-778e91f5ff5b&ce=3\"}]'),(3,'burakyilmaz','$2a$10$FHleB04IvE2iOw.4nwmhqu74.UMjRGIV23A0yMHAdgPWuNvFkkZcq','En sevdiğiniz yemek nedir?','$2a$10$o7Bbtu.xGaIvZQoee6snv.Z7yxu/MeTpGYJ3uAX.fhM31znc6AkWa','[{\"id\":\"nmY9i63t6qo\",\"name\":\"A Haber\",\"type\":\"youtube\",\"url\":\"https://www.youtube.com/watch?v=nmY9i63t6qo\"}]');
/*!40000 ALTER TABLE `users` ENABLE KEYS */;
UNLOCK TABLES;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

-- Dump completed on 2026-04-14 12:06:39
