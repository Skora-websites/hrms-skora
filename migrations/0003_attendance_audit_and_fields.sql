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

ALTER TABLE `attendance`
  ADD COLUMN IF NOT EXISTS `originalCheckIn` datetime(3) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `originalCheckOut` datetime(3) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `isAutoClosed` tinyint(1) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `autoCloseReason` text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `source` varchar(30) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `geoInDistanceMeters` double DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `geoInValid` tinyint(1) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `geoOutDistanceMeters` double DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `geoOutValid` tinyint(1) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `earlyDepartureRequested` tinyint(1) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `earlyDepartureReason` text DEFAULT NULL;

CREATE INDEX IF NOT EXISTS `ix_attendance_isAutoClosed` ON `attendance` (`isAutoClosed`);
CREATE INDEX IF NOT EXISTS `ix_attendance_source` ON `attendance` (`source`);
