-- =========================================================================
-- Migration: 0008_overlap_guard_indexes
-- Created: 2026-12-07 (Phase 3, G19/G2 — push guards into SQL)
--
-- The leave overlap guard and the payroll duplicate-period guard previously
-- loaded every active row into application memory and compared dates in JS.
-- They are now single SQL queries (lib/data/leave-requests.ts,
-- lib/data/payroll-runs.ts). These composite indexes serve those queries.
--
-- Rollback: ALTER TABLE ... DROP INDEX ... (safe, indexes only).
-- =========================================================================

SET FOREIGN_KEY_CHECKS = 0;

-- Leave overlap guard: tenant + user + active statuses + fromDate range
ALTER TABLE `leave_requests`
  ADD INDEX `ix_leave_tenant_user_status_from` (`tenantId`, `userId`, `status`, `fromDate`);

-- NOTE: payroll_runs keeps payGroupId/periodStart/periodEnd in its payload
-- (no extracted columns), so an index cannot serve that guard yet; the
-- duplicate-period guard uses a single JSON_VALUE query instead (see
-- lib/data/index.ts). Promoting those fields to columns is tracked as
-- migration 0008+ follow-up in docs/database.md payload-pruning.

SET FOREIGN_KEY_CHECKS = 1;
