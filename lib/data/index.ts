import "server-only";
import { getMySQLPool } from "@/lib/db/mysql";
import type { RowDataPacket } from "mysql2";

// ══════════════════════════════════════════════════════════════════
// lib/data — explicit SQL repositories (G1 phase-in)
// ══════════════════════════════════════════════════════════════════
// Repositories here use REAL SQL (mysql2) instead of the Mongo-dialect shim.
// They exist for the queries where correctness depends on precise SQL
// semantics (range overlaps, conditional updates, race safety) and for hot
// paths where the shim's per-field JSON_VALUE probing is too slow.
// New code should prefer this layer; the shim remains for legacy consumers
// until each domain is migrated (see docs/architecture.md layering rules).

export interface LeaveRequestRow {
  id: string;
  userId: string;
  status: string;
  fromDate: string;
  toDate: string;
}

/**
 * The one leave overlap query. A new request [from, to] clashes when an
 * active (pending/approved) request of the same user satisfies
 * `existing.fromDate <= new.toDate AND existing.toDate >= new.fromDate`.
 * Single SQL statement — replaces the previous per-status full scans plus
 * in-memory comparison.
 */
export async function findOverlappingActiveLeave(
  tenantId: string,
  userId: string,
  fromDate: Date | string,
  toDate: Date | string
): Promise<LeaveRequestRow | null> {
  const from = typeof fromDate === "string" ? fromDate : fromDate.toISOString().slice(0, 10);
  const to = typeof toDate === "string" ? toDate : toDate.toISOString().slice(0, 10);
  const pool = getMySQLPool();
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT legacyId AS id, userId, status,
            DATE_FORMAT(fromDate, '%Y-%m-%d') AS fromDate,
            DATE_FORMAT(toDate, '%Y-%m-%d') AS toDate
       FROM leave_requests
      WHERE tenantId = ?
        AND userId = ?
        AND status IN ('pending', 'approved')
        AND deletedAt IS NULL
        AND fromDate <= ?
        AND toDate >= ?
      ORDER BY fromDate ASC
      LIMIT 1`,
    [tenantId, userId, to, from]
  );
  return (rows[0] as unknown as LeaveRequestRow) ?? null;
}

export interface PayrollRunRow {
  id: string;
  status: string;
  periodStart: string;
  periodEnd: string;
}

/**
 * Duplicate-period guard for payroll: any non-failed run of the same pay
 * group whose period overlaps [start, end]. payGroupId/periodStart/periodEnd
 * live in the payload column (no extracted columns yet), so this compares
 * JSON_UNQUOTE(JSON_EXTRACT(...)) strings — safe because the writer always
 * stores ISO timestamps. JSON_EXTRACT (not JSON_VALUE) keeps this working on
 * MySQL 5.7, where JSON_VALUE does not exist.
 */
export async function findOverlappingPayrollRun(
  tenantId: string,
  payGroupId: string,
  periodStart: Date,
  periodEnd: Date
): Promise<PayrollRunRow | null> {
  const pool = getMySQLPool();
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT legacyId AS id,
            JSON_UNQUOTE(JSON_EXTRACT(payload, '$.status')) AS status,
            JSON_UNQUOTE(JSON_EXTRACT(payload, '$.periodStart')) AS periodStart,
            JSON_UNQUOTE(JSON_EXTRACT(payload, '$.periodEnd')) AS periodEnd
       FROM payroll_runs
      WHERE tenantId = ?
        AND deletedAt IS NULL
        AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.payGroupId')) = ?
        AND (JSON_UNQUOTE(JSON_EXTRACT(payload, '$.status')) IS NULL OR JSON_UNQUOTE(JSON_EXTRACT(payload, '$.status')) != 'failed')
        AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.periodStart')) <= ?
        AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.periodEnd')) >= ?
      ORDER BY JSON_UNQUOTE(JSON_EXTRACT(payload, '$.periodStart')) ASC
      LIMIT 1`,
    [tenantId, payGroupId, periodEnd.toISOString(), periodStart.toISOString()]
  );
  return (rows[0] as unknown as PayrollRunRow) ?? null;
}
