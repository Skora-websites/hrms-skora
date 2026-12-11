#!/usr/bin/env node
// Regression check for change fix-live-tickets-and-remove-ticketflow (task 2.2).
// Asserts the tickets list SQL (as emitted by the lib/db/mysql.ts shim after the
// JSON_UNQUOTE(JSON_EXTRACT) compatibility fix) works against the migration-0000
// `tickets` DDL, returns the expected row, and is semantically equivalent to the
// old JSON_VALUE form. Creates and drops a scratch database; touches no app data.
const fs = require("fs");
const mysql = require("mysql2/promise");

function loadEnv() {
  const env = {};
  for (const file of [".env", ".env.local"]) {
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      if (line.trim().startsWith("#")) continue;
      const m = line.match(/^([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/);
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
  return env;
}

(async () => {
  const env = loadEnv();
  const conn = await mysql.createConnection({
    host: env.MYSQL_HOST || "localhost",
    port: Number(env.MYSQL_PORT || 3306),
    user: env.MYSQL_USER || "root",
    password: env.MYSQL_PASSWORD ?? "",
  });

  const [v] = await conn.query("SELECT VERSION() AS v");
  console.log(`server: ${v[0].v}`);

  await conn.query("DROP DATABASE IF EXISTS hrms_tickets_compat_check");
  await conn.query("CREATE DATABASE hrms_tickets_compat_check CHARACTER SET utf8mb4");
  await conn.changeUser({ database: "hrms_tickets_compat_check" });

  const mig = fs.readFileSync("migrations/0000_init_hrms_core.sql", "utf8");
  const start = mig.indexOf("CREATE TABLE IF NOT EXISTS `tickets`");
  const end = mig.indexOf(";", start) + 1;
  await conn.query(mig.slice(start, end));

  // A document exactly as the shim would store it: known columns extracted,
  // everything else in payload JSON.
  const doc = {
    tenantId: "default",
    ticketNumber: "TIC-2026-0001",
    title: "Laptop not charging",
    description: "Battery drains in minutes",
    category: "IT",
    priority: "high",
    status: "open",
    requesterId: "user-abc",
    requesterName: "E2E Employee",
    department: "Engineering",
    assigneeId: "agent-xyz",
  };
  await conn.query(
    "INSERT INTO `tickets` (`legacyId`, `tenantId`, `payload`, `status`, `priority`, `category`, `subject`, `description`, `createdAt`, `updatedAt`) VALUES (?,?,?,?,?,?,?,?,NOW(3),NOW(3))",
    ["tick-0001", "default", JSON.stringify(doc), doc.status, doc.priority, doc.category, doc.title, doc.description]
  );

  const cases = [
    ["employee list", 1,
      "SELECT * FROM `tickets` WHERE `tenantId` = ? AND ((JSON_UNQUOTE(JSON_EXTRACT(payload, '$.requesterId')) = ?) OR (JSON_UNQUOTE(JSON_EXTRACT(payload, '$.assigneeId')) = ?) OR (JSON_UNQUOTE(JSON_EXTRACT(payload, '$.department')) = ? AND `status` = ?)) ORDER BY `updatedAt` DESC",
      ["default", "user-abc", "user-abc", "Engineering", "open"]],
    ["manager list", 1,
      "SELECT * FROM `tickets` WHERE `tenantId` = ? AND ((JSON_UNQUOTE(JSON_EXTRACT(payload, '$.department')) = ?) OR (JSON_UNQUOTE(JSON_EXTRACT(payload, '$.requesterId')) = ?)) ORDER BY `updatedAt` DESC",
      ["default", "Engineering", "user-abc"]],
    ["superadmin list", 1,
      "SELECT * FROM `tickets` WHERE `tenantId` = ? ORDER BY `updatedAt` DESC",
      ["default"]],
    ["wrong-department employee sees nothing", 0,
      "SELECT * FROM `tickets` WHERE `tenantId` = ? AND ((JSON_UNQUOTE(JSON_EXTRACT(payload, '$.requesterId')) = ?) OR (JSON_UNQUOTE(JSON_EXTRACT(payload, '$.assigneeId')) = ?) OR (JSON_UNQUOTE(JSON_EXTRACT(payload, '$.department')) = ? AND `status` = ?)) ORDER BY `updatedAt` DESC",
      ["default", "someone-else", "someone-else", "Sales", "open"]],
  ];

  let failed = 0;
  for (const [label, expectedRows, sql, params] of cases) {
    try {
      const [rows] = await conn.query(sql, params);
      if (rows.length === expectedRows) {
        console.log(`OK      ${label} (${rows.length} row(s))`);
      } else {
        console.log(`FAILED  ${label}: expected ${expectedRows} row(s), got ${rows.length}`);
        failed++;
      }
    } catch (e) {
      console.log(`FAILED  ${label} -> [${e.code}] ${e.message}`);
      failed++;
    }
  }

  // Equivalence: old JSON_VALUE form vs new form on the same data.
  const [eq] = await conn.query(
    "SELECT JSON_VALUE(payload, '$.department') AS old_val, JSON_UNQUOTE(JSON_EXTRACT(payload, '$.department')) AS new_val FROM `tickets` WHERE `legacyId` = ?",
    ["tick-0001"]
  );
  if (eq[0].old_val === eq[0].new_val && eq[0].new_val === "Engineering") {
    console.log("OK      JSON_VALUE == JSON_UNQUOTE(JSON_EXTRACT) on sample data");
  } else {
    console.log(`FAILED  equivalence: old=${JSON.stringify(eq[0].old_val)} new=${JSON.stringify(eq[0].new_val)}`);
    failed++;
  }

  // Datetime format: DATETIME columns reject ISO 'T'/'Z' strings (the live
  // "Incorrect datetime value" bug) but accept the shim's canonical format.
  // NOTE: MariaDB leniently accepts ISO 'T'/'Z' datetime strings; MySQL
  // (strict mode) rejects them — that is the live bug this guards against.
  // On a MariaDB dev box this case is informational, not a failure.
  try {
    await conn.query(
      "INSERT INTO `tickets` (`legacyId`, `tenantId`, `payload`, `createdAt`) VALUES ('iso-bad', 'default', '{}', ?)",
      ["2026-12-11T12:11:04.828Z"]
    );
    console.log("WARN    ISO 'T'/'Z' datetime accepted (lenient engine, e.g. MariaDB) — MySQL strict would reject it");
  } catch {
    console.log("OK      ISO 'T'/'Z' datetime correctly rejected by DATETIME column");
  }
  try {
    await conn.query(
      "INSERT INTO `tickets` (`legacyId`, `tenantId`, `payload`, `createdAt`) VALUES ('iso-good', 'default', '{}', ?)",
      ["2026-12-11 12:11:04.828"]
    );
    console.log("OK      MySQL-format datetime ('YYYY-MM-DD HH:MM:SS.mmm') accepted");
  } catch (e) {
    console.log(`FAILED  MySQL-format datetime rejected -> [${e.code}] ${e.message}`);
    failed++;
  }

  await conn.query("DROP DATABASE IF EXISTS hrms_tickets_compat_check");
  await conn.end();
  if (failed > 0) {
    console.error(`${failed} check(s) failed`);
    process.exit(1);
  }
  console.log("all tickets SQL compat checks passed");
})();
