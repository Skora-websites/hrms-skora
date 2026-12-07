import { it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";

// ══════════════════════════════════════════════════════════════════
// Audit-log retention job (Phase 6): rows older than the window move to
// _archive_audit_logs and leave the live table; recent rows stay.
// ══════════════════════════════════════════════════════════════════

const TENANT = "test-retention";
const RUN = Date.now();
let conn: mysql.Connection;

beforeAll(async () => {
  const envPath = path.resolve(__dirname, "..", ".env.local");
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const i = t.indexOf("=");
      if (i > 0) process.env[t.slice(0, i).trim()] = t.slice(i + 1).trim();
    }
  }
  conn = await mysql.createConnection({
    host: process.env.MYSQL_HOST || "localhost",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD ?? "",
    database: process.env.MYSQL_DATABASE || "hrms",
    multipleStatements: true,
  });
});

afterAll(async () => {
  // Clean the rows we created (archive + live), keep the table itself —
  // it is a legitimate production table once created.
  await conn?.execute("DELETE FROM `_archive_audit_logs` WHERE tenantId = ?", [TENANT]);
  await conn?.execute("DELETE FROM `audit_logs` WHERE tenantId = ?", [TENANT]);
  await conn?.end();
});

async function seedAudit(id: string, ageMonths: number) {
  const created = new Date(Date.now() - ageMonths * 30 * 86_400_000);
  const payload = JSON.stringify({ _id: id, id, tenantId: TENANT, action: "settings_update", createdAt: created });
  await conn.execute(
    "INSERT INTO audit_logs (legacyId, tenantId, payload, action, createdAt) VALUES (?, ?, ?, 'settings_update', ?)",
    [id, TENANT, payload, created]
  );
}

it("archives old audit rows and keeps recent ones", { timeout: 60000 }, async () => {
  await conn.execute("CREATE TABLE IF NOT EXISTS `_archive_audit_logs` LIKE `audit_logs`");
  await conn.execute("DELETE FROM `_archive_audit_logs` WHERE tenantId = ?", [TENANT]);
  await conn.execute("DELETE FROM `audit_logs` WHERE tenantId = ?", [TENANT]);

  await seedAudit("aud-old-1-" + RUN, 48); // 4 years old → archive
  await seedAudit("aud-old-2-" + RUN, 40); // ~3.3 years → archive
  await seedAudit("aud-new-" + RUN, 2);    // 2 months → keep

  const { executeAuditLogRetention } = await import("@/services/hrm/automations/retention");

  // Dry run: reports eligible count, moves nothing
  const dry = await executeAuditLogRetention(TENANT, { dryRun: true });
  expect(dry.dryRun).toBe(true);
  expect(dry.eligible).toBe(2);
  expect(dry.archived).toBe(0);

  // Real run
  const result = await executeAuditLogRetention(TENANT, {});
  expect(result.archived).toBe(2);
  expect(result.batches).toBeGreaterThanOrEqual(1);

  const [live]: any = await conn.execute(
    "SELECT legacyId FROM audit_logs WHERE tenantId = ? ORDER BY legacyId", [TENANT]
  );
  expect(live.map((r: any) => r.legacyId)).toEqual(["aud-new-" + RUN]);

  const [archived]: any = await conn.execute(
    "SELECT legacyId FROM _archive_audit_logs WHERE tenantId = ? ORDER BY legacyId", [TENANT]
  );
  expect(archived.map((r: any) => r.legacyId).sort()).toEqual(
    ["aud-old-1-" + RUN, "aud-old-2-" + RUN].sort()
  );

  // Idempotent: second run moves nothing
  const again = await executeAuditLogRetention(TENANT, {});
  expect(again.archived).toBe(0);
});
