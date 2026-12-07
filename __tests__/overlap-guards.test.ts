import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";

// ══════════════════════════════════════════════════════════════════
// SQL overlap guards (G1/G19 phase-in):
//   - findOverlappingActiveLeave replaces per-status scans + JS compare
//   - findOverlappingPayrollRun replaces the payload scan + JS compare
// ══════════════════════════════════════════════════════════════════

const TENANT = "test-overlap";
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
  await conn?.execute("DELETE FROM leave_requests WHERE tenantId = ?", [TENANT]);
  await conn?.execute("DELETE FROM payroll_runs WHERE tenantId = ?", [TENANT]);
  await conn?.end();
});

function seedLeave(id: string, userId: string, status: string, from: string, to: string) {
  return conn.execute(
    "INSERT INTO leave_requests (legacyId, tenantId, payload, userId, fromDate, toDate, status) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [id, TENANT, JSON.stringify({ _id: id, id, tenantId: TENANT, userId, status, fromDate: from, toDate: to }), userId, from, to, status]
  );
}

describe("SQL overlap guards", () => {
  it("finds an overlapping active leave, ignores rejected/cancelled and non-overlapping", { timeout: 30000 }, async () => {
    const user = "u-overlap-" + RUN;
    await seedLeave("lr-pending-" + RUN, user, "pending", "2026-06-02", "2026-06-04");
    await seedLeave("lr-rejected-" + RUN, user, "rejected", "2026-06-02", "2026-06-04");
    await seedLeave("lr-far-" + RUN, user, "approved", "2026-07-01", "2026-07-05");

    const { findOverlappingActiveLeave } = await import("@/lib/data");

    // Exact overlap
    const hit = await findOverlappingActiveLeave(TENANT, user, new Date("2026-06-03"), new Date("2026-06-05"));
    expect(hit).not.toBeNull();
    expect(hit!.status).toBe("pending");

    // Touching boundary counts as overlap (existing toDate >= new fromDate)
    const touch = await findOverlappingActiveLeave(TENANT, user, new Date("2026-06-04"), new Date("2026-06-10"));
    expect(touch).not.toBeNull();

    // No overlap
    const miss = await findOverlappingActiveLeave(TENANT, user, new Date("2026-06-10"), new Date("2026-06-12"));
    expect(miss).toBeNull();

    // Other user's request must not match
    const other = await findOverlappingActiveLeave(TENANT, "someone-else-" + RUN, new Date("2026-06-03"), new Date("2026-06-05"));
    expect(other).toBeNull();
  });

  it("finds an overlapping payroll run via payload fields", { timeout: 30000 }, async () => {
    const payGroupId = "pg-" + RUN;
    const payload = JSON.stringify({
      _id: "pr-" + RUN, id: "pr-" + RUN, tenantId: TENANT, payGroupId,
      periodStart: "2026-06-01T00:00:00.000Z", periodEnd: "2026-06-30T00:00:00.000Z",
      status: "completed", createdAt: new Date(), updatedAt: new Date(),
    });
    await conn.execute(
      "INSERT INTO payroll_runs (legacyId, tenantId, payload, status, year, month) VALUES (?, ?, ?, 'completed', 2026, 6)",
      ["pr-" + RUN, TENANT, payload]
    );

    const { findOverlappingPayrollRun } = await import("@/lib/data");

    const hit = await findOverlappingPayrollRun(TENANT, payGroupId, new Date("2026-06-15"), new Date("2026-07-15"));
    expect(hit).not.toBeNull();
    expect(hit!.id).toBe("pr-" + RUN);

    // Non-overlapping period misses
    const miss = await findOverlappingPayrollRun(TENANT, payGroupId, new Date("2026-08-01"), new Date("2026-08-31"));
    expect(miss).toBeNull();

    // Different pay group misses
    const other = await findOverlappingPayrollRun(TENANT, "pg-other-" + RUN, new Date("2026-06-15"), new Date("2026-07-15"));
    expect(other).toBeNull();
  });
});
