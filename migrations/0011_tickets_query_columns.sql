-- =========================================================================
-- Migration: 0011_tickets_query_columns
-- Created: 2026-12-11
--
-- Performance fix for the tickets list query. getTickets() filters on
-- requesterId / assigneeId / department via the db shim, which probes
-- JSON_UNQUOTE(JSON_EXTRACT(payload, '$.field')) when no real column
-- exists. MySQL cannot index JSON path filters, so every list load is a
-- full table scan parsing every row's payload - minutes on populated
-- tables, and enough concurrent loads saturate the 20-connection pool.
--
-- Adds the columns the shim's HIGH_FREQUENCY_SCHEMAS already expects
-- (new rows are populated automatically on insert), backfills existing
-- rows from their payload, and indexes the filter paths.
--
-- Idempotency: each DDL statement is guarded via information_schema +
-- PREPARE (MySQL has no ADD COLUMN/INDEX IF NOT EXISTS; PREPARE also
-- accepts only a single statement, hence one block per statement).
-- =========================================================================

SET FOREIGN_KEY_CHECKS = 0;

-- ── tickets: requesterId ─────────────────────────────────────────────────
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tickets' AND COLUMN_NAME = 'requesterId') = 0,
  'ALTER TABLE `tickets` ADD COLUMN `requesterId` varchar(64) DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ── tickets: assigneeId ──────────────────────────────────────────────────
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tickets' AND COLUMN_NAME = 'assigneeId') = 0,
  'ALTER TABLE `tickets` ADD COLUMN `assigneeId` varchar(64) DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ── tickets: department ──────────────────────────────────────────────────
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tickets' AND COLUMN_NAME = 'department') = 0,
  'ALTER TABLE `tickets` ADD COLUMN `department` varchar(64) DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ── tickets: ticketNumber ────────────────────────────────────────────────
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tickets' AND COLUMN_NAME = 'ticketNumber') = 0,
  'ALTER TABLE `tickets` ADD COLUMN `ticketNumber` varchar(64) DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ── tickets: backfill from payload ───────────────────────────────────────
UPDATE `tickets`
SET `requesterId` = JSON_UNQUOTE(JSON_EXTRACT(`payload`, '$.requesterId'))
WHERE `requesterId` IS NULL
  AND JSON_EXTRACT(`payload`, '$.requesterId') IS NOT NULL;

UPDATE `tickets`
SET `assigneeId` = JSON_UNQUOTE(JSON_EXTRACT(`payload`, '$.assigneeId'))
WHERE `assigneeId` IS NULL
  AND JSON_EXTRACT(`payload`, '$.assigneeId') IS NOT NULL;

UPDATE `tickets`
SET `department` = JSON_UNQUOTE(JSON_EXTRACT(`payload`, '$.department'))
WHERE `department` IS NULL
  AND JSON_EXTRACT(`payload`, '$.department') IS NOT NULL;

UPDATE `tickets`
SET `ticketNumber` = JSON_UNQUOTE(JSON_EXTRACT(`payload`, '$.ticketNumber'))
WHERE `ticketNumber` IS NULL
  AND JSON_EXTRACT(`payload`, '$.ticketNumber') IS NOT NULL;

-- ── tickets: indexes for the role-scoped list query ──────────────────────
SET @s = IF((SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tickets' AND INDEX_NAME = 'ix_tickets_dept_status') = 0,
  'ALTER TABLE `tickets` ADD INDEX `ix_tickets_dept_status` (`tenantId`, `department`, `status`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tickets' AND INDEX_NAME = 'ix_tickets_requester') = 0,
  'ALTER TABLE `tickets` ADD INDEX `ix_tickets_requester` (`tenantId`, `requesterId`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tickets' AND INDEX_NAME = 'ix_tickets_assignee') = 0,
  'ALTER TABLE `tickets` ADD INDEX `ix_tickets_assignee` (`tenantId`, `assigneeId`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tickets' AND INDEX_NAME = 'ix_tickets_ticketNumber') = 0,
  'ALTER TABLE `tickets` ADD INDEX `ix_tickets_ticketNumber` (`tenantId`, `ticketNumber`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ── ticket_comments: ticketId column + index ─────────────────────────────
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ticket_comments' AND COLUMN_NAME = 'ticketId') = 0,
  'ALTER TABLE `ticket_comments` ADD COLUMN `ticketId` varchar(64) DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ticket_comments' AND INDEX_NAME = 'ix_ticket_comments_ticket') = 0,
  'ALTER TABLE `ticket_comments` ADD INDEX `ix_ticket_comments_ticket` (`tenantId`, `ticketId`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

UPDATE `ticket_comments`
SET `ticketId` = JSON_UNQUOTE(JSON_EXTRACT(`payload`, '$.ticketId'))
WHERE `ticketId` IS NULL
  AND JSON_EXTRACT(`payload`, '$.ticketId') IS NOT NULL;

SET FOREIGN_KEY_CHECKS = 1;
