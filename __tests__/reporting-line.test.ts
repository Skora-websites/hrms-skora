import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";

// ══════════════════════════════════════════════════════════════════
// Regression test (E2E catch, 2026-12-07): isDirectReport must work with
// the system's REAL user ids — arbitrary legacyId strings like truncated
// emails — not just 24-hex ObjectIds. The Phase-1 refactor briefly gated on
// ObjectId.isValid and silently broke manager approval scoping.
// ══════════════════════════════════════════════════════════════════

const TENANT = "test-reporting-line";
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
  await conn?.execute("DELETE FROM users WHERE tenantId = ?", [TENANT]);
  await conn?.end();
});

async function seedUser(id: string, email: string, name: string, managerId?: string) {
  const payload = JSON.stringify({
    _id: id, id, tenantId: TENANT, email, displayName: name,
    role: "employee", status: "active", createdAt: new Date(), updatedAt: new Date(),
  });
  await conn.execute(
    "INSERT INTO users (legacyId, tenantId, payload, email, role, status, reportingManagerId, reportingManager) VALUES (?, ?, ?, ?, 'employee', 'active', ?, ?)",
    [id, TENANT, payload, email, managerId ?? null, managerId ? "E2E Manager" : null]
  );
}

describe("isDirectReport with email-style (non-ObjectId) user ids", () => {
  it("matches via the canonical reportingManagerId column", { timeout: 30000 }, async () => {
    const mgrId = `e2e.mgr.${RUN}@example.com`.slice(0, 24); // truncated-email-style id
    const empId = `e2e.emp.${RUN}@example.com`.slice(0, 24);
    await seedUser(mgrId, mgrId + ".x", "E2E Manager");
    await seedUser(empId, empId + ".x", "E2E Employee", mgrId);

    const { isDirectReport } = await import("@/lib/reporting-line");
    expect(await isDirectReport(mgrId, empId)).toBe(true);
    // Unrelated manager is not a match
    expect(await isDirectReport("other.mgr@example.com".slice(0, 24), empId)).toBe(false);
    // Legacy name match still honored as fallback
    expect(await isDirectReport("someone-else", empId)).toBe(false);
  });
});
