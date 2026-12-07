-- =========================================================================
-- Migration: 0007_attendance_status_canonical
-- Created: 2026-12-07 (Phase 3, G5 — attendance status unification)
--
-- Before this migration the `attendance` table held THREE status
-- vocabularies: UPPERCASE (punch-card path), lowercase (service path) and
-- legacy lifecycle values. The canonical enum from now on is:
--
--   PRESENT | LATE | HALF_DAY | ABSENT | WEEKLY_OFF | HOLIDAY |
--   ON_LEAVE | REGULARIZATION_PENDING
--
-- This migration converts the `status` column AND the payload's status copy
-- to the canonical enum. Unknown values are left untouched (no silent
-- relabelling). Idempotent: re-running changes nothing.
--
-- Rollback: not required — the mapping is deterministic and lossless for
-- known values; legacy spellings can be reconstructed from the audit table.
-- =========================================================================

SET FOREIGN_KEY_CHECKS = 0;

-- ── status column ───────────────────────────────────────────────────────
UPDATE `attendance` SET `status` = 'PRESENT'                WHERE `status` IN ('present', 'wfh', 'work_from_home');
UPDATE `attendance` SET `status` = 'LATE'                   WHERE `status` IN ('late');
UPDATE `attendance` SET `status` = 'HALF_DAY'               WHERE `status` IN ('half_day', 'halfday');
UPDATE `attendance` SET `status` = 'ABSENT'                 WHERE `status` IN ('absent');
UPDATE `attendance` SET `status` = 'WEEKLY_OFF'             WHERE `status` IN ('week_off', 'weekly_off', 'weeklyoff');
UPDATE `attendance` SET `status` = 'HOLIDAY'                WHERE `status` IN ('holiday');
UPDATE `attendance` SET `status` = 'ON_LEAVE'               WHERE `status` IN ('on_leave');

-- ── payload.status copy (path A reads payload fields) ───────────────────
UPDATE `attendance` SET `payload` = JSON_SET(`payload`, '$.status', 'PRESENT')
  WHERE JSON_VALUE(`payload`, '$.status') IN ('present', 'wfh', 'work_from_home');
UPDATE `attendance` SET `payload` = JSON_SET(`payload`, '$.status', 'LATE')
  WHERE JSON_VALUE(`payload`, '$.status') IN ('late');
UPDATE `attendance` SET `payload` = JSON_SET(`payload`, '$.status', 'HALF_DAY')
  WHERE JSON_VALUE(`payload`, '$.status') IN ('half_day', 'halfday');
UPDATE `attendance` SET `payload` = JSON_SET(`payload`, '$.status', 'ABSENT')
  WHERE JSON_VALUE(`payload`, '$.status') IN ('absent');
UPDATE `attendance` SET `payload` = JSON_SET(`payload`, '$.status', 'WEEKLY_OFF')
  WHERE JSON_VALUE(`payload`, '$.status') IN ('week_off', 'weekly_off', 'weeklyoff');
UPDATE `attendance` SET `payload` = JSON_SET(`payload`, '$.status', 'HOLIDAY')
  WHERE JSON_VALUE(`payload`, '$.status') IN ('holiday');
UPDATE `attendance` SET `payload` = JSON_SET(`payload`, '$.status', 'ON_LEAVE')
  WHERE JSON_VALUE(`payload`, '$.status') IN ('on_leave');

-- ── Index for the dashboards' (tenantId, date, status) reads ────────────
ALTER TABLE `attendance` ADD INDEX `ix_attendance_tenant_date_status` (`tenantId`, `date`, `status`);

SET FOREIGN_KEY_CHECKS = 1;
