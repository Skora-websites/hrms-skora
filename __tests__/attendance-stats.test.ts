import { it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";

// ══════════════════════════════════════════════════════════════════
// G5 read-normalization integration: legacy lowercase rows and canonical
// uppercase rows must both be counted by calculateAttendanceStats.
// ══════════════════════════════════════════════════════════════════

const TENANT = "test-att-stats";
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
  await conn?.execute("DELETE FROM attendance WHERE tenantId = ?", [TENANT]);
  await conn?.execute("DELETE FROM attendance_stats WHERE tenantId = ?", [TENANT]);
  await conn?.end();
});

function seedRow(id: string, userId: string, date: string, status: string, extra: Record<string, unknown> = {}) {
  const payload = JSON.stringify({
    _id: id, id, tenantId: TENANT, userId, date, status, ...extra,
    createdAt: new Date(), updatedAt: new Date(),
  });
  return conn.execute(
    "INSERT INTO attendance (legacyId, tenantId, payload, userId, date, status) VALUES (?, ?, ?, ?, ?, ?)",
    [id, TENANT, payload, userId, date, status]
  );
}

it("calculateAttendanceStats counts legacy and canonical rows identically", { timeout: 30000 }, async () => {
  const userId = "user-att-" + RUN;
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const pad = String(month).padStart(2, "0");
  // Five days this month in the two vocabularies
  const day = (n: number) => `${year}-${pad}-${String(n).padStart(2, "0")}`;
  await seedRow("att-a-" + RUN, userId, day(2), "present", { totalHours: 8 });          // legacy lowercase
  await seedRow("att-b-" + RUN, userId, day(3), "PRESENT", { totalHours: 8 });          // canonical
  await seedRow("att-c-" + RUN, userId, day(4), "half_day", { totalHours: 4 });         // legacy
  await seedRow("att-d-" + RUN, userId, day(5), "week_off", {});                        // legacy
  await seedRow("att-e-" + RUN, userId, day(6), "on_leave", {});                        // legacy

  const { calculateAttendanceStats } = await import("@/services/hrm/attendance");
  const stats: any = await calculateAttendanceStats(TENANT, userId, month, year);

  expect(stats.presentDays).toBe(2);          // legacy + canonical
  expect(stats.halfDays).toBe(1);
  expect(stats.weeklyOffs).toBe(1);
  expect(stats.leaves).toBe(1);
  expect(stats.absentDays).toBe(0);
  expect(stats.totalWorkHours).toBe(20);
});

it("getTodayStats normalizes legacy statuses", { timeout: 30000 }, async () => {
  const userId = "user-att2-" + RUN;
  const d = new Date();
  const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  await seedRow("att-f-" + RUN, userId, dateStr, "present", {});
  await seedRow("att-g-" + RUN, "other-" + RUN, dateStr, "ABSENT", {});

  const { getAttendanceDashboard } = await import("@/services/hrm/attendance");
  const s: any = await getAttendanceDashboard(TENANT, d);
  expect(s.present).toBe(1);
  expect(s.absent).toBe(1);
  expect(s.total).toBe(2);
});
