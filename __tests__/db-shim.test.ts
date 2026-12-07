import { it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";

// ══════════════════════════════════════════════════════════════════
// DB shim regression test — findOneAndUpdate must return the post-update
// document when the update mutates a field used in its own filter.
// Before the 2026-12-07 fix, status-flipping updates APPLIED but returned
// null, which made approveLeave skip the balance deduction (P0).
// ══════════════════════════════════════════════════════════════════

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

let probeId = "";

afterAll(async () => {
  if (!probeId) return;
  const conn = await mysql.createConnection({ host: process.env.MYSQL_HOST, port: Number(process.env.MYSQL_PORT || 3306), user: process.env.MYSQL_USER, password: process.env.MYSQL_PASSWORD, database: process.env.MYSQL_DATABASE });
  await conn.execute("DELETE FROM approval_instances WHERE legacyId = ?", [probeId]);
  await conn.end();
});

it("findOneAndUpdate returns the updated doc for a status-flipping update", async () => {
  const { getDb } = await import("@/lib/db/mongo-helper");
  const db = await getDb();
  const ins = await db!.collection("approval_instances").insertOne({
    tenantId: "shim-probe",
    chainId: "x",
    entityType: "probe",
    entityId: "p1",
    status: "pending",
    currentStep: 1,
  } as any);
  probeId = ins.insertedId;

  const res: any = await db!.collection("approval_instances").findOneAndUpdate(
    { legacyId: probeId, status: "pending" },
    { $set: { status: "approved", decidedById: "actor-1" } },
    { returnDocument: "after" }
  );
  expect(res).not.toBeNull();
  expect(res.status).toBe("approved");
  expect(res.decidedById).toBe("actor-1");

  // A second decision on the now-decided row must return null (race lost).
  const raced = await db!.collection("approval_instances").findOneAndUpdate(
    { legacyId: probeId, status: "pending" },
    { $set: { status: "rejected" } },
    { returnDocument: "after" }
  );
  expect(raced).toBeNull();

  // No-op update on an unchanged matching row still reports matched.
  const noop = await db!.collection("approval_instances").findOneAndUpdate(
    { legacyId: probeId },
    { $set: { status: "approved" } },
    { returnDocument: "after" }
  );
  expect(noop).not.toBeNull();
});
