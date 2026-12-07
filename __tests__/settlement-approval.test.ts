import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";

// ══════════════════════════════════════════════════════════════════
// Exit settlement dual-control flow (G13 extension):
//   create (pending) → HR step approve (still pending) →
//   finance approve (final → approved) → disburse allowed.
//   Disburse while pending must throw.
// ══════════════════════════════════════════════════════════════════

const TENANT = "test-settlement";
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
  await conn?.execute("DELETE FROM approval_actions WHERE tenantId = ?", [TENANT]);
  await conn?.execute("DELETE FROM approval_instances WHERE tenantId = ?", [TENANT]);
  await conn?.execute("DELETE FROM approval_chains WHERE tenantId = ?", [TENANT]);
  await conn?.execute("DELETE FROM audit_logs WHERE tenantId = ?", [TENANT]);
  await conn?.execute("DELETE FROM exit_settlements WHERE tenantId = ?", [TENANT]);
  await conn?.end();
});

describe("exit settlement approval flow", () => {
  it("blocks disbursement until HR then finance approve", { timeout: 60000 }, async () => {
    const { createExitSettlement, approveExitSettlement, disburseExitSettlement } = await import(
      "@/services/hrm/exit/settlement"
    );

    const settlement: any = await createExitSettlement(TENANT, {
      userId: "user-exit-" + RUN,
      employeeName: "Test Exit",
      netSettlementAmount: 42000,
      createdBy: "user-hr-initiator",
    } as any);
    expect(settlement.id).toBeDefined();
    expect(String((settlement as any).approvalStatus ?? "pending")).toBe("pending");

    // 1. Disburse while pending → locked
    await expect(disburseExitSettlement(settlement.id, "user-hr-1")).rejects.toThrow(/locked/);

    // 2. Creator cannot approve (self-approval ban)
    const self = await approveExitSettlement(settlement.id, "user-hr-initiator", "hr_admin", "approve");
    expect(self.ok).toBe(false);
    expect(self.code).toBe("SELF_APPROVAL");

    // 3. Employee role cannot decide step 1
    const emp = await approveExitSettlement(settlement.id, "user-emp-1", "employee", "approve");
    expect(emp.ok).toBe(false);
    expect(emp.code).toBe("FORBIDDEN");

    // 4. HR band approves step 1 → still pending (finance step remains)
    const hr = await approveExitSettlement(settlement.id, "user-hr-1", "hr_admin", "approve", "clearances verified");
    expect(hr.ok).toBe(true);
    expect(hr.approvalStatus).toBe("pending");

    // 5. Disburse STILL locked before finance step
    await expect(disburseExitSettlement(settlement.id, "user-fin-1")).rejects.toThrow(/locked/);

    // 6. Finance approves final step → approved
    const fin = await approveExitSettlement(settlement.id, "user-fin-1", "finance_admin", "approve", "payment verified");
    expect(fin.ok).toBe(true);
    expect(fin.approvalStatus).toBe("approved");

    // 7. Now disbursement succeeds and marks the employee resigned
    const disbursed: any = await disburseExitSettlement(settlement.id, "user-fin-1");
    expect(disbursed.status).toBe("disbursed");
  });

  it("rejection at any step locks disbursement", { timeout: 60000 }, async () => {
    const { createExitSettlement, approveExitSettlement, disburseExitSettlement } = await import(
      "@/services/hrm/exit/settlement"
    );
    const s: any = await createExitSettlement(TENANT, {
      userId: "user-exit-rej-" + RUN,
      employeeName: "Reject Case",
      createdBy: "user-hr-initiator",
    } as any);
    const rej = await approveExitSettlement(s.id, "user-hr-1", "hr_admin", "reject", "figures wrong");
    expect(rej.ok).toBe(true);
    expect(rej.approvalStatus).toBe("rejected");
    await expect(disburseExitSettlement(s.id, "user-fin-1")).rejects.toThrow(/locked/);
  });
});
