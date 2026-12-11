-- =========================================================================
-- Migration: 0009_sessions_expires_at_index
-- Created: 2026-12-11
--
-- F6 (CWE-613): DB-side session-expiry enforcement support.
--
-- Sessions are stored Mongo-style over MySQL (lib/db/mysql.ts): document
-- fields without a real column live in the `payload` longtext JSON column,
-- and lib/auth.ts writes `expiresAt` exactly that way. The cron route's
-- "session-cleanup" job (app/api/hrm/v2/cron/run/route.ts) purges with
--   db.collection("sessions").deleteMany({ expiresAt: { $lt: new Date() } })
-- which needs a real, indexed `expiresAt` column to be correct and fast.
--
-- 1. Add the column (fresh installs already get it from the
--    HIGH_FREQUENCY_SCHEMAS `sessions` DDL template in lib/db/mysql.ts).
-- 2. Backfill from the JSON payload for rows written before this migration.
--    Values are ISO-8601 UTC ("...T...Z" from Date.toISOString()), so 'T'
--    and 'Z' are stripped before STR_TO_DATE.
-- 3. Index the column.
-- =========================================================================

SET FOREIGN_KEY_CHECKS = 0;

ALTER TABLE `sessions`
  ADD COLUMN `expiresAt` datetime(3) DEFAULT NULL;

UPDATE `sessions`
SET `expiresAt` = STR_TO_DATE(
      REPLACE(REPLACE(
        JSON_UNQUOTE(JSON_EXTRACT(`payload`, '$.expiresAt')),
        'T', ' '),
      'Z', ''),
      '%Y-%m-%d %H:%i:%s.%f')
WHERE `expiresAt` IS NULL
  AND `payload` IS NOT NULL
  AND JSON_VALID(`payload`)
  AND JSON_EXTRACT(`payload`, '$.expiresAt') IS NOT NULL;

ALTER TABLE `sessions`
  ADD INDEX `ix_sessions_expiresAt` (`expiresAt`);

SET FOREIGN_KEY_CHECKS = 1;
