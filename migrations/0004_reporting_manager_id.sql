-- =========================================================================
-- Migration: 0004_reporting_manager_id
-- Created: Phase 1 of the post-audit program (docs/implementation-plan.md)
--
-- Adds `reportingManagerId` to `users`. Reporting lines were previously
-- stored as EITHER the manager's ObjectId OR their displayName in
-- `reportingManager` (see AUDIT: app/api/hrm/v2/leaves/route.ts
-- isDirectReport fell back to a displayName match, which breaks when two
-- managers share a display name).
--
-- After applying, run:  node scripts/backfill-reporting-manager.js
-- It populates reportingManagerId and prints an ambiguity report for any
-- value that could not be resolved unambiguously.
--
-- Rollback: ALTER TABLE `users` DROP COLUMN `reportingManagerId`;
-- (safe — the legacy `reportingManager` column is kept read-only for one
-- release before removal).
-- =========================================================================

SET FOREIGN_KEY_CHECKS = 0;

ALTER TABLE `users`
  ADD COLUMN `reportingManagerId` varchar(64) DEFAULT NULL AFTER `reportingManager`;

ALTER TABLE `users`
  ADD INDEX `ix_users_reportingManagerId` (`reportingManagerId`);

SET FOREIGN_KEY_CHECKS = 1;
