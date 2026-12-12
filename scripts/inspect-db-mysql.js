#!/usr/bin/env node
/**
 * READ-ONLY inspection of the database — prints table counts and user
 * samples so we can see what the data looks like before touching anything.
 * MySQL port of the mongo-era scripts/inspect-db.js (deleted with the rest
 * of the mongo-era scripts — no driver installed).
 *   node scripts/inspect-db-mysql.js
 */
const fs = require("fs");
const path = require("path");
const mysql = require(path.join(__dirname, "..", "node_modules", "mysql2", "promise"));

const envPath = path.join(__dirname, "..", ".env.local");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

async function main() {
  const conn = await mysql.createConnection({
    host: process.env.MYSQL_HOST || "localhost",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD || "",
    database: process.env.MYSQL_DATABASE || "hrms",
  });

  console.log("Database:", process.env.MYSQL_DATABASE || "hrms");

  const [tables] = await conn.query("SHOW TABLES");
  console.log("\n=== Tables & row counts ===");
  for (const row of tables) {
    const name = Object.values(row)[0];
    const [[{ n }]] = await conn.query("SELECT COUNT(*) n FROM `" + name + "`");
    console.log("  " + name + ": " + n);
  }

  const [[{ n: total }]] = await conn.query("SELECT COUNT(*) n FROM users");
  console.log("\n=== users (" + total + " total) ===");
  const [byRole] = await conn.query("SELECT role, COUNT(*) n FROM users GROUP BY role ORDER BY n DESC");
  console.log("By role:", byRole.map((r) => r.role + ": " + r.n).join(", "));

  const [byDomain] = await conn.query(
    "SELECT SUBSTRING_INDEX(email, '@', -1) domain, COUNT(*) n FROM users GROUP BY domain ORDER BY n DESC"
  );
  console.log("By email domain:", byDomain.map((r) => r.domain + ": " + r.n).join(", "));

  const [byStatus] = await conn.query(
    "SELECT COALESCE(status, '(NULL)') st, COUNT(*) n FROM users GROUP BY st ORDER BY n DESC"
  );
  console.log("By status:", byStatus.map((r) => r.st + ": " + r.n).join(", "));

  console.log("\n--- super_admin accounts ---");
  const [supers] = await conn.query(
    "SELECT email, displayName, status, createdAt FROM users WHERE role IN ('super_admin','superadmin')"
  );
  for (const u of supers) {
    console.log(
      "  " + u.email + " | " + (u.displayName || "-") + " | status=" + u.status +
      " | created=" + (u.createdAt ? u.createdAt.toISOString() : "-")
    );
  }

  console.log("\n--- first 20 non-admin users (sample) ---");
  const [sample] = await conn.query(
    "SELECT email, displayName, role, status, createdAt FROM users WHERE role NOT IN ('super_admin','superadmin') ORDER BY createdAt ASC LIMIT 20"
  );
  for (const u of sample) {
    console.log(
      "  " + u.email + " | " + (u.displayName || "-") + " | role=" + u.role +
      " | status=" + u.status + " | created=" + (u.createdAt ? u.createdAt.toISOString() : "-")
    );
  }

  await conn.end();
}

main().catch((e) => {
  console.error("[inspect-db-mysql] FAILED:", e.message);
  process.exit(1);
});
