-- =========================================================================
-- Migration: 0009_sessions_expires_at_index
-- Created: 2026-12-11
--
-- F6 (CWE-613) follow-up: DB-side TTL enforcement support.
--
-- The cron route's "session-cleanup" job (app/api/hrm/v2/cron/run/route.ts)
-- purges expired sessions through the Mongo-style shim:
--   db.collection("sessions").deleteMany({ expiresAt: { $lt: new Date() } })
-- The shim's filter translator prefers the real `expiresAt` column when it
-- exists (falling back to JSON_EXTRACT on `payload` otherwise). Rows written
-- before this migration keep expiry ONLY inside the JSON payload, so after
-- the column is added those rows read NULL and would never match the purge
-- (and session lookups in lib/auth.ts would fail closed). The backfill
-- copies expiry out of the payload; the index turns the purge from a table
-- scan into a range scan.
--
-- Timezone: payload dates are ISO-8601 UTC (Date -> JSON.stringify gives
-- "YYYY-MM-DDTHH:MM:SS.sssZ"); the backfill keeps UTC-naive datetimes.
-- Idempotency: scripts/migrate.js records applied migrations, so this runs
-- exactly once per deployment.
-- =========================================================================

SET FOREIGN_KEY_CHECKS = 0;

ALTER TABLE `sessions`
  ADD COLUMN `expiresAt` datetime(3) DEFAULT NULL;

UPDATE `sessions`
SET `expiresAt` = STR_TO_DATE(
      JSON_UNQUOTE(JSON_EXTRACT(`payload`, '$.expiresAt')),
      '%Y-%m-%dT%H:%i:%s.%fZ')
WHERE `expiresAt` IS NULL
  AND `payload` IS NOT NULL
  AND JSON_EXTRACT(`payload`, '$.expiresAt') IS NOT NULL;

ALTER TABLE `sessions`
  ADD INDEX `ix_sessions_expiresAt` (`expiresAt`);

SET FOREIGN_KEY_CHECKS = 1;
