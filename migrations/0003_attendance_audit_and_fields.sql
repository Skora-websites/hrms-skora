-- Attendance audit log and attendance metadata fields
-- Adds audit trail for all attendance mutations and preserves original punch data.

CREATE TABLE IF NOT EXISTS `attendance_audit` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `legacyId` char(24) DEFAULT NULL,
  `tenantId` varchar(64) NOT NULL DEFAULT 'default',
  `attendanceId` varchar(64) DEFAULT NULL,
  `userId` varchar(64) DEFAULT NULL,
  `action` varchar(50) NOT NULL,
  `changedBy` varchar(64) DEFAULT NULL,
  `changedByRole` varchar(50) DEFAULT NULL,
  `changedAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `oldJson` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (`oldJson` is null or json_valid(`oldJson`)),
  `newJson` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (`newJson` is null or json_valid(`newJson`)),
  `reason` text DEFAULT NULL,
  `source` varchar(50) DEFAULT NULL,
  `ipAddress` varchar(64) DEFAULT NULL,
  `payload` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (`payload` is null or json_valid(`payload`)),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_attendance_audit_legacyId` (`legacyId`),
  KEY `ix_attendance_audit_tenantId` (`tenantId`),
  KEY `ix_attendance_audit_attendanceId` (`attendanceId`),
  KEY `ix_attendance_audit_userId` (`userId`),
  KEY `ix_attendance_audit_action` (`action`),
  KEY `ix_attendance_audit_changedAt` (`changedAt`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- MySQL 8 has no ADD COLUMN IF NOT EXISTS / CREATE INDEX IF NOT EXISTS
-- (MariaDB-only syntax). Guard each column and index via information_schema
-- + PREPARE, mirroring migration 0009's idempotency pattern.

SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance' AND COLUMN_NAME = 'originalCheckIn');
SET @add_col = IF(@col_exists = 0,
  'ALTER TABLE `attendance` ADD COLUMN `originalCheckIn` datetime(3) DEFAULT NULL',
  'SELECT 1');
PREPARE stmt FROM @add_col;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance' AND COLUMN_NAME = 'originalCheckOut');
SET @add_col = IF(@col_exists = 0,
  'ALTER TABLE `attendance` ADD COLUMN `originalCheckOut` datetime(3) DEFAULT NULL',
  'SELECT 1');
PREPARE stmt FROM @add_col;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance' AND COLUMN_NAME = 'isAutoClosed');
SET @add_col = IF(@col_exists = 0,
  'ALTER TABLE `attendance` ADD COLUMN `isAutoClosed` tinyint(1) DEFAULT 0',
  'SELECT 1');
PREPARE stmt FROM @add_col;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance' AND COLUMN_NAME = 'autoCloseReason');
SET @add_col = IF(@col_exists = 0,
  'ALTER TABLE `attendance` ADD COLUMN `autoCloseReason` text DEFAULT NULL',
  'SELECT 1');
PREPARE stmt FROM @add_col;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance' AND COLUMN_NAME = 'source');
SET @add_col = IF(@col_exists = 0,
  'ALTER TABLE `attendance` ADD COLUMN `source` varchar(30) DEFAULT NULL',
  'SELECT 1');
PREPARE stmt FROM @add_col;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance' AND COLUMN_NAME = 'geoInDistanceMeters');
SET @add_col = IF(@col_exists = 0,
  'ALTER TABLE `attendance` ADD COLUMN `geoInDistanceMeters` double DEFAULT NULL',
  'SELECT 1');
PREPARE stmt FROM @add_col;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance' AND COLUMN_NAME = 'geoInValid');
SET @add_col = IF(@col_exists = 0,
  'ALTER TABLE `attendance` ADD COLUMN `geoInValid` tinyint(1) DEFAULT NULL',
  'SELECT 1');
PREPARE stmt FROM @add_col;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance' AND COLUMN_NAME = 'geoOutDistanceMeters');
SET @add_col = IF(@col_exists = 0,
  'ALTER TABLE `attendance` ADD COLUMN `geoOutDistanceMeters` double DEFAULT NULL',
  'SELECT 1');
PREPARE stmt FROM @add_col;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance' AND COLUMN_NAME = 'geoOutValid');
SET @add_col = IF(@col_exists = 0,
  'ALTER TABLE `attendance` ADD COLUMN `geoOutValid` tinyint(1) DEFAULT NULL',
  'SELECT 1');
PREPARE stmt FROM @add_col;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance' AND COLUMN_NAME = 'earlyDepartureRequested');
SET @add_col = IF(@col_exists = 0,
  'ALTER TABLE `attendance` ADD COLUMN `earlyDepartureRequested` tinyint(1) DEFAULT 0',
  'SELECT 1');
PREPARE stmt FROM @add_col;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance' AND COLUMN_NAME = 'earlyDepartureReason');
SET @add_col = IF(@col_exists = 0,
  'ALTER TABLE `attendance` ADD COLUMN `earlyDepartureReason` text DEFAULT NULL',
  'SELECT 1');
PREPARE stmt FROM @add_col;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @idx_exists = (SELECT COUNT(DISTINCT INDEX_NAME) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance' AND INDEX_NAME = 'ix_attendance_isAutoClosed');
SET @add_idx = IF(@idx_exists = 0,
  'CREATE INDEX `ix_attendance_isAutoClosed` ON `attendance` (`isAutoClosed`)',
  'SELECT 1');
PREPARE stmt FROM @add_idx;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @idx_exists = (SELECT COUNT(DISTINCT INDEX_NAME) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance' AND INDEX_NAME = 'ix_attendance_source');
SET @add_idx = IF(@idx_exists = 0,
  'CREATE INDEX `ix_attendance_source` ON `attendance` (`source`)',
  'SELECT 1');
PREPARE stmt FROM @add_idx;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
