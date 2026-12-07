import "server-only";
import { getMySQLPool, withTransaction } from "@/lib/db/mysql";
import type { ResultSetHeader, RowDataPacket } from "mysql2";

// ══════════════════════════════════════════════════════════════════
// Audit-log retention (Phase 6)
// ══════════════════════════════════════════════════════════════════
// `audit_logs` grows unbounded (docs/database.md §5). This job moves rows
// older than the retention window into `_archive_audit_logs` — a like-shaped
// table created on first run — in bounded transactional batches so no single
// statement locks the table for long. Archival (not deletion): the data
// survives, satisfying the ≥3-year retention requirement from docs/prd.md.

export interface RetentionResult {
  table: string;
  cutoffDate: string;
  eligible: number;
  archived: number;
  batches: number;
  dryRun: boolean;
}

const BATCH_SIZE = 1000;
const MAX_BATCHES_PER_RUN = 20; // ≤20k rows per invocation — cron-safe

export async function executeAuditLogRetention(
  tenantId: string = "default",
  options: { olderThanMonths?: number; dryRun?: boolean } = {}
): Promise<RetentionResult> {
  const olderThanMonths = options.olderThanMonths ?? 36; // prd.md: ≥3 years
  const cutoff = new Date(Date.now() - olderThanMonths * 30 * 86_400_000);
  const cutoffIso = cutoff.toISOString();
  const dryRun = options.dryRun ?? false;

  const pool = getMySQLPool();

  // Archive table with the same shape (and indexes) as the live table.
  await pool.query("CREATE TABLE IF NOT EXISTS `_archive_audit_logs` LIKE `audit_logs`");

  const [countRows] = await pool.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS c FROM `audit_logs` WHERE `createdAt` < ?",
    [cutoff]
  );
  const eligible = Number((countRows[0] as any)?.c ?? 0);

  if (dryRun || eligible === 0) {
    return { table: "_archive_audit_logs", cutoffDate: cutoffIso, eligible, archived: 0, batches: 0, dryRun };
  }

  let archived = 0;
  let batches = 0;
  while (batches < MAX_BATCHES_PER_RUN) {
    const moved = await moveBatch(cutoff);
    if (moved === 0) break;
    archived += moved;
    batches++;
  }

  return { table: "_archive_audit_logs", cutoffDate: cutoffIso, eligible, archived, batches, dryRun };
}

async function moveBatch(cutoff: Date): Promise<number> {
  // One transaction per batch: copy → delete. The ORDER BY id LIMIT makes
  // the copy and delete select the SAME rows even under concurrent inserts
  // (both walk the primary key from the oldest row).
  return withTransaction(async (conn) => {
    const [copyRes] = await conn.query<ResultSetHeader>(
      `INSERT INTO \`_archive_audit_logs\`
         (\`legacyId\`, \`tenantId\`, \`createdAt\`, \`updatedAt\`, \`deletedAt\`, \`payload\`,
          \`action\`, \`performedById\`, \`performedByName\`, \`targetUserId\`, \`targetUserEmail\`,
          \`details\`, \`metadata\`, \`ipAddress\`)
       SELECT \`legacyId\`, \`tenantId\`, \`createdAt\`, \`updatedAt\`, \`deletedAt\`, \`payload\`,
              \`action\`, \`performedById\`, \`performedByName\`, \`targetUserId\`, \`targetUserEmail\`,
              \`details\`, \`metadata\`, \`ipAddress\`
         FROM \`audit_logs\`
        WHERE \`createdAt\` < ?
        ORDER BY \`id\` ASC
        LIMIT ${BATCH_SIZE}`,
      [cutoff]
    );
    const moved = copyRes?.affectedRows ?? 0;
    if (moved === 0) return 0;
    await conn.query(
      `DELETE FROM \`audit_logs\`
        WHERE \`createdAt\` < ?
        ORDER BY \`id\` ASC
        LIMIT ${moved}`,
      [cutoff]
    );
    return moved;
  });
}
