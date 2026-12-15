-- 0012: Guarantee one attendance row per user per day.
--
-- recordPunchIn does findOne-then-insert; two concurrent punches (double-tap,
-- retry after a flaky network, the new one-tap auto-punch racing a manual
-- tap) could both pass the existence check and insert duplicate rows for the
-- same (tenantId, userId, date). A unique index makes the database the
-- arbiter; recordPunchIn catches ER_DUP_ENTRY and re-reads the winner.
--
-- Re-punch-in after punch-out RESUMES the same row (punchOutTime is unset),
-- so a single row per user+date is the invariant — the index is safe.

-- 1. Collapse any existing duplicates (keep the oldest row per group; later
--    duplicates from the race carry no additional information).
DELETE a FROM attendance a
JOIN (
  SELECT MIN(id) AS keep_id, tenantId, userId, date
  FROM attendance
  WHERE userId IS NOT NULL AND date IS NOT NULL
  GROUP BY tenantId, userId, date
  HAVING COUNT(*) > 1
) dup
  ON a.tenantId = dup.tenantId AND a.userId = dup.userId AND a.date = dup.date
 AND a.id > dup.keep_id;

-- 2. Enforce the invariant going forward.
ALTER TABLE attendance
  ADD UNIQUE KEY uq_attendance_tenant_user_date (tenantId, userId, date);
