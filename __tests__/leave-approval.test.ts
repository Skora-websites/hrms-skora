import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";

// ══════════════════════════════════════════════════════════════════
// Regression test for the shim findOneAndUpdate P0 fix, exercised through
// approveLeave: the approval must now RETURN the request AND deduct the
// balance. Before the fix the row was flipped to approved but the function
// returned null → balance never deducted, route returned 404.
// ══════════════════════════════════════════════════════════════════

const TENANT = "test-leave-fix";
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
  await conn?.execute(`DELETE FROM leave_requests WHERE tenantId = '${TENANT}'`);
  await conn?.execute(`DELETE FROM leave_balances WHERE tenantId = '${TENANT}'`);
  await conn?.execute(`DELETE FROM leave_balance_history WHERE tenantId = '${TENANT}'`);
  await conn?.execute(`DELETE FROM leave_types WHERE tenantId = '${TENANT}'`);
  await conn?.end();
});

async function insertLeaveRequest(id: string, userId: string, leaveTypeId: string, totalDays: number) {
  const year = new Date().getFullYear();
  const payload = JSON.stringify({
    _id: id, id, tenantId: TENANT, userId, leaveTypeId, leaveTypeName: "Test EL",
    fromDate: `${year}-06-02`, toDate: `${year}-06-03`, totalDays,
    reason: "integration test", status: "pending", createdAt: new Date(), updatedAt: new Date(),
  });
  await conn.execute(
    "INSERT INTO leave_requests (legacyId, tenantId, payload, userId, leaveTypeId, fromDate, toDate, totalDays, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')",
    [id, TENANT, payload, userId, leaveTypeId, `${year}-06-02`, `${year}-06-03`, totalDays]
  );
}

describe("approveLeave balance integrity (shim-fix regression)", () => {
  it("approving a pending request returns the request AND moves pending → used", { timeout: 30000 }, async () => {
    const year = new Date().getFullYear();
    const typeId = "lt-test-" + RUN;
    const userId = "user-leavetest-" + RUN;
    const reqId = "lr-test-" + RUN;

    // Seed leave type + balance (entitled 10, pending 2, used 0, remaining 8)
    await conn.execute(
      "INSERT INTO leave_types (legacyId, tenantId, payload, name, code, annualQuota) VALUES (?, ?, ?, 'Test EL', 'TESTEL', 10)",
      [typeId, TENANT, JSON.stringify({ _id: typeId, id: typeId, tenantId: TENANT, name: "Test EL", code: "TESTEL", annualQuota: 10 })]
    );
    const balPayload = JSON.stringify({
      _id: "bal-" + RUN, id: "bal-" + RUN, tenantId: TENANT, userId, leaveTypeId: typeId,
      year, entitled: 10, used: 0, pending: 2, remaining: 8, carriedForward: 0,
      createdAt: new Date(), updatedAt: new Date(),
    });
    await conn.execute(
      "INSERT INTO leave_balances (legacyId, tenantId, payload, userId, leaveTypeId, year) VALUES (?, ?, ?, ?, ?, ?)",
      ["bal-" + RUN, TENANT, balPayload, userId, typeId, year]
    );
    await insertLeaveRequest(reqId, userId, typeId, 2);

    const { approveLeave } = await import("@/services/hrm/leave");
    const beforeBal: any = await conn.execute("SELECT payload FROM leave_balances WHERE legacyId = ?", ["bal-" + RUN]);
    console.log("SEEDPAYLOAD " + JSON.stringify(beforeBal[0][0].payload));
    const decided: any = await approveLeave(reqId, "approver-1");
    expect(decided).not.toBeNull();
    expect(decided.status).toBe("approved");
    expect(String(decided.approvedById)).toBe("approver-1");

    // Balance must have moved: pending 2→0, used 0→2
    const [balRows]: any = await conn.execute(
      "SELECT JSON_VALUE(payload,'$.pending') p, JSON_VALUE(payload,'$.used') u, payload FROM leave_balances WHERE legacyId = ?",
      ["bal-" + RUN]
    );
    console.log("POSTPAYLOAD " + JSON.stringify(balRows[0].payload));
    expect(Number(balRows[0].p)).toBe(0);
    expect(Number(balRows[0].u)).toBe(2);

    // History row must exist
    const [hist]: any = await conn.execute(
      "SELECT COUNT(*) c FROM leave_balance_history WHERE tenantId = ? AND userId = ?",
      [TENANT, userId]
    );
    expect(Number(hist[0].c)).toBeGreaterThanOrEqual(1);
  });

  it("re-approving the same request changes nothing (atomic guard)", { timeout: 30000 }, async () => {
    const reqId = "lr-test-" + RUN;
    const { approveLeave } = await import("@/services/hrm/leave");
    const second: any = await approveLeave(reqId, "approver-2");
    // Already approved → the pending filter no longer matches → null
    expect(second).toBeNull();
    const [balRows]: any = await conn.execute(
      "SELECT JSON_VALUE(payload,'$.used') u FROM leave_balances WHERE legacyId = ?",
      ["bal-" + RUN]
    );
    expect(Number(balRows[0].u)).toBe(2); // unchanged
  });
});
