#!/usr/bin/env node
/**
 * Seed E2E fixture accounts (Phase 7 — docs/testing.md §2).
 *
 * Creates/updates one account per role in the LOCAL development database
 * with the password from E2E_TEST_PASSWORD (never a default). Accounts use
 * obviously-test emails and are flagged with mustChangePassword: false so
 * the login fence does not intercept the specs (the onboarding spec tests
 * that fence separately via a fresh registration).
 *
 * Idempotent: re-running updates the password hash and re-activates.
 * Usage: node scripts/seed-e2e-fixtures.js
 */
const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");
const bcrypt = require("bcryptjs");

function loadEnv() {
  for (const file of [".env", ".env.local"]) {
    const full = path.resolve(process.cwd(), file);
    if (!fs.existsSync(full)) continue;
    for (const line of fs.readFileSync(full, "utf8").split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const i = t.indexOf("=");
      if (i > 0) process.env[t.slice(0, i).trim()] = t.slice(i + 1).trim();
    }
  }
}

const FIXTURES = [
  { email: "e2e.employee@skorainfotech.com", first: "E2E", last: "Employee", role: "employee", name: "E2E Employee" },
  { email: "e2e.manager@skorainfotech.com", first: "E2E", last: "Manager", role: "manager", name: "E2E Manager" },
  { email: "e2e.hr@skorainfotech.com", first: "E2E", last: "HR", role: "hr_admin", name: "E2E HR Admin" },
];

async function main() {
  loadEnv();
  const password = process.env.E2E_TEST_PASSWORD;
  if (!password || password.length < 8) {
    console.error("E2E_TEST_PASSWORD must be set in .env.local (min 8 chars). Refusing defaults.");
    process.exit(1);
  }
  const hash = await bcrypt.hash(password, 12);

  const conn = await mysql.createConnection({
    host: process.env.MYSQL_HOST || "localhost",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD ?? "",
    database: process.env.MYSQL_DATABASE || "hrms",
  });

  const tenantId = "default";
  let created = 0, updated = 0;

  for (const f of FIXTURES) {
    const payload = JSON.stringify({
      id: f.email, email: f.email, displayName: f.name,
      firstName: f.first, lastName: f.last, role: f.role,
      status: "active", loginStatus: "enabled",
      passwordHash: hash, mustChangePassword: false,
      tenantId, createdAt: new Date(), updatedAt: new Date(),
      onboardingStatus: "approved",
    });
    const [existing] = await conn.execute(
      "SELECT legacyId FROM `users` WHERE JSON_VALUE(payload, '$.email') = ? OR email = ? LIMIT 1",
      [f.email, f.email]
    );
    if (existing.length > 0) {
      await conn.execute(
        "UPDATE `users` SET payload = ?, role = ?, status = 'active' WHERE legacyId = ?",
        [payload, f.role, existing[0].legacyId]
      );
      updated++;
    } else {
      await conn.execute(
        "INSERT INTO `users` (legacyId, tenantId, payload, email, role, status) VALUES (?, ?, ?, ?, ?, 'active')",
        [f.email, tenantId, payload, f.email, f.role]
      );
      created++;
    }
    // Wire the manager's reporting line so approval scoping works: employee → manager.
  }

  // Reporting line: employee reports to manager (canonical id + legacy name).
  const [mgrRow] = await conn.execute(
    "SELECT legacyId, JSON_VALUE(payload,'$.displayName') dn FROM `users` WHERE email = 'e2e.manager@skorainfotech.com'"
  );
  const [empRow] = await conn.execute(
    "SELECT legacyId, payload FROM `users` WHERE email = 'e2e.employee@skorainfotech.com'"
  );
  if (mgrRow.length && empRow.length) {
    const rawPayload = empRow[0].payload;
    const empPayload = typeof rawPayload === "string" ? JSON.parse(rawPayload) : rawPayload;
    empPayload.reportingManagerId = mgrRow[0].legacyId;
    empPayload.reportingManager = mgrRow[0].dn || "E2E Manager";
    // IMPORTANT: write the COLUMNS, not just the payload — migration 0004
    // made reportingManagerId a real column and query filters read columns.
    await conn.execute(
      "UPDATE `users` SET payload = ?, reportingManagerId = ?, reportingManager = ? WHERE legacyId = ?",
      [JSON.stringify(empPayload), mgrRow[0].legacyId, mgrRow[0].dn || "E2E Manager", empRow[0].legacyId]
    );
    console.log("reporting line: e2e employee → e2e manager (columns + payload)");
  }

  // Leave balance for the employee so leave application succeeds.
  const year = new Date().getFullYear();
  const [ltRows] = await conn.execute("SELECT legacyId FROM `leave_types` LIMIT 1");
  let leaveTypeId = ltRows[0] && ltRows[0].legacyId;
  if (!leaveTypeId) {
    const ltPayload = JSON.stringify({ id: "lt-e2e-annual", tenantId, name: "E2E Annual", code: "E2EAN", annualQuota: 20, createdAt: new Date(), updatedAt: new Date() });
    await conn.execute(
      "INSERT INTO `leave_types` (legacyId, tenantId, payload, name, code, annualQuota) VALUES ('lt-e2e-annual', ?, ?, 'E2E Annual', 'E2EAN', 20)",
      [tenantId, ltPayload]
    );
    leaveTypeId = "lt-e2e-annual";
  }
  const [emp2] = await conn.execute("SELECT legacyId FROM `users` WHERE email = 'e2e.employee@skorainfotech.com'");
  if (emp2.length) {
    const balPayload = JSON.stringify({
      id: "bal-e2e-" + year, tenantId, userId: emp2[0].legacyId, leaveTypeId,
      year, entitled: 20, used: 0, pending: 0, remaining: 20, carriedForward: 0,
      createdAt: new Date(), updatedAt: new Date(),
    });
    const [balExisting] = await conn.execute(
      "SELECT legacyId FROM `leave_balances` WHERE legacyId = ? AND JSON_VALUE(payload,'$.userId') = ? LIMIT 1",
      ["bal-e2e-" + year, emp2[0].legacyId]
    );
    if (balExisting.length === 0) {
      await conn.execute(
        "INSERT INTO `leave_balances` (legacyId, tenantId, payload, userId, leaveTypeId, year) VALUES (?, ?, ?, ?, ?, ?)",
        ["bal-e2e-" + year, tenantId, balPayload, emp2[0].legacyId, leaveTypeId, year]
      );
      console.log("leave balance seeded for e2e employee");
    }
  }

  console.log(`E2E fixtures ready: created=${created} updated=${updated}`);
  await conn.end();
}

main().catch((e) => { console.error(e.stack || e);
  console.error("seed failed:", e.message);
  process.exit(1);
});
