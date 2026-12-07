import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";

// Load .env.local for the local MySQL instance (vitest does not load it).
beforeAll(() => {
  const envPath = path.resolve(__dirname, "..", ".env.local");
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const i = t.indexOf("=");
      if (i > 0) process.env[t.slice(0, i).trim()] = t.slice(i + 1).trim();
    }
  }
});

const RUN = "test-approvals-" + Date.now();

async function cleanup() {
  const conn = await mysql.createConnection({
    host: process.env.MYSQL_HOST || "localhost",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD ?? "",
    database: process.env.MYSQL_DATABASE || "hrms",
  });
  await conn.execute("DELETE FROM approval_actions WHERE tenantId = 'test-approval-engine'");
  await conn.execute("DELETE FROM approval_instances WHERE tenantId = 'test-approval-engine'");
  await conn.execute("DELETE FROM approval_delegations WHERE tenantId = 'test-approval-engine'");
  await conn.execute("DELETE FROM approval_chains WHERE tenantId = 'test-approval-engine'");
  await conn.execute("DELETE FROM audit_logs WHERE tenantId = 'test-approval-engine'");
  await conn.end();
}

describe("approval engine (G6) — integration", () => {
  it("start → forbidden for wrong role → self-approval ban → finance approves → final", { timeout: 30000 }, async () => {
    await cleanup();
    const {
      startApproval,
      decideApproval,
      getApprovalInstance,
    } = await import("@/services/hrm/approvals");

    const tenantId = "test-approval-engine";
    const entityId = RUN;

    // 1. Start — default payroll_run chain is [finance_admin | super_admin]
    const started = await startApproval({
      tenantId,
      entityType: "payroll_run",
      entityId,
      initiatorId: "user-hr-1",
      metadata: { totalNetPay: 123456 },
    });
    expect(started.status).toBe("pending");

    // 2. Idempotent start returns the same instance
    const again = await startApproval({
      tenantId,
      entityType: "payroll_run",
      entityId,
      initiatorId: "user-hr-1",
    });
    expect(again.id).toBe(started.id);

    // 3. Employee role cannot decide
    const asEmployee = await decideApproval({
      instanceId: started.id,
      actorId: "user-emp-1",
      actorRole: "employee",
      decision: "approve",
    });
    expect(asEmployee.ok).toBe(false);
    expect(asEmployee.code).toBe("FORBIDDEN");

    // 4. Self-approval banned (initiator deciding)
    const self = await decideApproval({
      instanceId: started.id,
      actorId: "user-hr-1",
      actorRole: "finance_admin",
      decision: "approve",
    });
    expect(self.ok).toBe(false);
    expect(self.code).toBe("SELF_APPROVAL");

    // 5. Finance role approves → final (single-step chain)
    const ok = await decideApproval({
      instanceId: started.id,
      actorId: "user-fin-1",
      actorRole: "finance_admin",
      decision: "approve",
      note: "ok",
    });
    expect(ok.ok).toBe(true);
    expect(ok.status).toBe("approved");

    // 6. Re-deciding conflicts
    const twice = await decideApproval({
      instanceId: started.id,
      actorId: "user-fin-2",
      actorRole: "super_admin",
      decision: "approve",
    });
    expect(twice.ok).toBe(false);
    expect(twice.code).toBe("CONFLICT");

    const instance = await getApprovalInstance(tenantId, "payroll_run", entityId);
    expect((instance as any).status).toBe("approved");
    expect((instance as any).decidedById).toBe("user-fin-1");
  });

  it("multi-step chain advances and rejection ends the instance", { timeout: 30000 }, async () => {
    const { startApproval, decideApproval } = await import("@/services/hrm/approvals");
    const tenantId = "test-approval-engine";
    const entityId = RUN + "-exit";

    const started = await startApproval({
      tenantId,
      entityType: "exit_settlement", // chain: HR → finance
      entityId,
      initiatorId: "user-hr-1",
    });
    expect(started.status).toBe("pending");

    // Step 1 is HR-band; a manager is not authorized.
    const mgr = await decideApproval({
      instanceId: started.id,
      actorId: "user-mgr-1",
      actorRole: "manager",
      decision: "approve",
    });
    expect(mgr.ok).toBe(false);
    expect(mgr.code).toBe("FORBIDDEN");

    // Step 1: HR approves → still pending (step 2)
    const hr = await decideApproval({
      instanceId: started.id,
      actorId: "user-hr-2",
      actorRole: "hr_admin",
      decision: "approve",
    });
    expect(hr.ok).toBe(true);
    expect(hr.status).toBe("pending"); // advanced to step 2

    // Step 2: finance REJECTS → final rejected
    const fin = await decideApproval({
      instanceId: started.id,
      actorId: "user-fin-1",
      actorRole: "finance_admin",
      decision: "reject",
      note: "figures do not match attendance",
    });
    expect(fin.ok).toBe(true);
    expect(fin.status).toBe("rejected");
  });

  it("concurrent decisions: exactly one wins", { timeout: 30000 }, async () => {
    const { startApproval, decideApproval } = await import("@/services/hrm/approvals");
    const tenantId = "test-approval-engine";
    const entityId = RUN + "-race";

    const started = await startApproval({
      tenantId,
      entityType: "payroll_run",
      entityId,
      initiatorId: "user-hr-1",
    });

    const [a, b] = await Promise.all([
      decideApproval({ instanceId: started.id, actorId: "user-fin-1", actorRole: "finance_admin", decision: "approve" }),
      decideApproval({ instanceId: started.id, actorId: "user-fin-2", actorRole: "finance_admin", decision: "approve" }),
    ]);
    const winners = [a, b].filter((r) => r.ok);
    const losers = [a, b].filter((r) => !r.ok);
    expect(winners).toHaveLength(1);
    expect(losers[0].code).toBe("CONFLICT");
  });

  it("delegation lets the backup decide at a named-user step", { timeout: 30000 }, async () => {
    const { setDelegation, getActiveDelegate } = await import("@/services/hrm/approvals");
    const tenantId = "test-approval-engine";
    const today = new Date().toISOString().slice(0, 10);
    const soon = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

    await setDelegation({ tenantId, managerId: "user-mgr-9", delegateId: "user-mgr-10", fromDate: today, toDate: soon });
    expect(await getActiveDelegate(tenantId, "user-mgr-9")).toBe("user-mgr-10");
  });

  afterAll(async () => {
    await cleanup();
  });
});
