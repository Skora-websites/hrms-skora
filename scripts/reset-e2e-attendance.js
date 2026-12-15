#!/usr/bin/env node
/**
 * Clears today's attendance rows for the E2E fixture accounts so
 * e2e/punch-offline-kudos.spec.ts can run again on the same day (a punch
 * cycle can only happen once per day).
 *
 * Usage: node scripts/reset-e2e-attendance.js
 */
require("dotenv").config({ path: ".env.local" });
const mysql = require("mysql2/promise");

(async () => {
  const pool = mysql.createPool({
    host: process.env.MYSQL_HOST || "localhost",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database: process.env.MYSQL_DATABASE || "hrms",
  });
  try {
    // date is stored as IST-midnight UTC (18:30 of the previous day), so
    // compare on the IST calendar day.
    const [res] = await pool.query(
      "DELETE FROM attendance WHERE userId LIKE 'e2e.%' AND DATE(CONVERT_TZ(date, '+00:00', '+05:30')) = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30'))"
    );
    console.log(`Deleted ${res.affectedRows} attendance row(s) for e2e fixtures today.`);
  } finally {
    await pool.end();
  }
})();
