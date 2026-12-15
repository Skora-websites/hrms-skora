import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";

// ══════════════════════════════════════════════════════════════════
// Midnight punch-out: a punch-in just before 00:00 IST leaves the open
// record on yesterday's date key. Punching out "today" must still close
// it (recordPunchOut falls back to the most recent OPEN record).
// ══════════════════════════════════════════════════════════════════

const TENANT = "test-midnight";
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
  await conn?.end();
});

function istDateKey(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

describe("midnight punch-out fallback", () => {
  it(
    "closes yesterday's open record when today's date key has none",
    { timeout: 30000 },
    async () => {
      const userId = "u-midnight-" + RUN; // 10 + 13 = 23 chars, fits char(24)
      const legacyId = "lr-mid-" + RUN;
      const yesterday = istDateKey(-1);
      const punchInISO = new Date(Date.now() - 13 * 3600000).toISOString(); // ~13h ago

      await conn.execute(
        "INSERT INTO attendance (legacyId, tenantId, payload, userId, date, status) VALUES (?, ?, ?, ?, ?, ?)",
        [
          legacyId,
          TENANT,
          JSON.stringify({
            _id: legacyId,
            id: legacyId,
            tenantId: TENANT,
            userId,
            userName: "Midnight Tester",
            date: yesterday,
            punchInTime: punchInISO,
            // recordPunchIn never writes the key; omit it like production rows
            auxState: "active",
            auxHistory: [{ state: "active", startTime: punchInISO }],
            status: "PRESENT",
          }),
          userId,
          yesterday,
          "PRESENT",
        ]
      );

      const { recordPunchOut } = await import("@/lib/db/attendance");
      const today = istDateKey(0);
      const ok = await recordPunchOut(userId, today, TENANT);
      expect(ok).toBe(true);

      const [rows]: any = await conn.execute(
        "SELECT payload FROM attendance WHERE legacyId = ?",
        [legacyId]
      );
      // mysql2 may hand the longtext payload back as a parsed object on some
      // setups — normalize before asserting.
      const raw = rows[0].payload;
      const doc = typeof raw === "string" ? JSON.parse(raw) : raw;
      expect(doc.punchOutTime).toBeTruthy();
      expect(new Date(doc.punchOutTime).getTime()).toBeGreaterThan(
        new Date(doc.punchInTime).getTime()
      );
      // Work hours were computed from the AUX history
      expect(typeof doc.workHours).toBe("number");
    }
  );

  it("does not punch out when there is no open record at all", { timeout: 30000 }, async () => {
    const { recordPunchOut } = await import("@/lib/db/attendance");
    const ok = await recordPunchOut("u-midnight-none-" + RUN, istDateKey(0), TENANT);
    expect(ok).toBe(false);
  });
});
