#!/usr/bin/env node
/**
 * Seed the README-documented demo accounts into MySQL (idempotent upsert).
 *
 * The legacy scripts/seed-demo-data.js targeted MongoDB and was deleted with
 * the other mongo-era scripts (no driver, no MONGODB_URI in this project).
 * This version upserts only the three demo users so `npm run dev` login
 * works locally. Existing rows are never deleted; email is the unique key.
 *
 * Usage: node scripts/seed-demo-users-mysql.js
 */
const fs = require("fs");
const path = require("path");

const mysql = require(path.join(__dirname, "..", "node_modules", "mysql2", "promise"));
const bcrypt = require(path.join(__dirname, "..", "node_modules", "bcryptjs"));

// Load .env.local without printing any values (file is optional — CI passes env directly).
const envPath = path.join(__dirname, "..", ".env.local");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const DEMO_USERS = [
  { email: "manager.demo@company.com", password: "Manager@123", role: "manager", displayName: "Demo Manager", firstName: "Demo", lastName: "Manager" },
  { email: "employee.one@company.com", password: "Employee@123", role: "employee", displayName: "Employee One", firstName: "Employee", lastName: "One" },
  { email: "employee.two@company.com", password: "Employee@123", role: "employee", displayName: "Employee Two", firstName: "Employee", lastName: "Two" },
];

async function main() {
  // Demo-data guard: this script seeds accounts with publicly documented
  // passwords (README). It must never run against a production database —
  // refuse unless deliberately opted in.
  if (process.env.NODE_ENV === "production" || process.env.ALLOW_DEMO_SEED !== "1") {
    console.error("[seed-mysql] REFUSED: seeds demo accounts with documented passwords.");
    console.error("           Local dev only — run with ALLOW_DEMO_SEED=1 to proceed.");
    process.exit(1);
  }

  const pool = mysql.createPool({
    host: process.env.MYSQL_HOST || "localhost",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD || "",
    database: process.env.MYSQL_DATABASE || "hrms",
    waitForConnections: true,
    connectionLimit: 2,
  });

  for (const u of DEMO_USERS) {
    const passwordHash = await bcrypt.hash(u.password, 12);
    await pool.execute(
      `INSERT INTO users
         (email, displayName, firstName, lastName, role, status, tenantId, passwordHash, mustChangePassword)
       VALUES (?, ?, ?, ?, ?, 'active', 'default', ?, 0)
       ON DUPLICATE KEY UPDATE
         displayName = VALUES(displayName),
         firstName = VALUES(firstName),
         lastName = VALUES(lastName),
         role = VALUES(role),
         status = 'active',
         passwordHash = VALUES(passwordHash),
         mustChangePassword = 0`,
      [u.email, u.displayName, u.firstName, u.lastName, u.role, passwordHash]
    );
    console.log(`  upserted ${u.email} (${u.role})`);
  }

  await pool.end();
  console.log("[seed-mysql] demo accounts ready — login with manager.demo@company.com / Manager@123");
}

main().catch((e) => {
  console.error("[seed-mysql] FAILED:", e.message);
  process.exit(1);
});
