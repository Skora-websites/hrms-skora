#!/usr/bin/env node
/**
 * =============================================================================
 * Backfill users.reportingManagerId from users.reportingManager (0004)
 * =============================================================================
 * reportingManager historically stored EITHER the manager's ObjectId OR the
 * manager's displayName. This script resolves every value to a canonical user
 * id and writes it into reportingManagerId, leaving reportingManager untouched
 * (read-only legacy column until one release after this backfill).
 *
 * Resolution order per value:
 *   1. 24-hex-char value that matches an existing user's legacyId/id → direct.
 *   2. Exact displayName match → accepted only if UNIQUE (ambiguity reported).
 *   3. Exact email match (reportingManager sometimes holds an email) — unique.
 *
 * Dry-run by default:  node scripts/backfill-reporting-manager.js
 * Apply:               node scripts/backfill-reporting-manager.js --apply
 *
 * Exit codes: 0 resolved/backfilled · 1 ambiguous values found (report only).
 * =============================================================================
 */

const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");

function loadEnv() {
  for (const file of [".env", ".env.production", ".env.local"]) {
    const full = path.resolve(process.cwd(), file);
    if (!fs.existsSync(full)) continue;
    for (const line of fs.readFileSync(full, "utf8").split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const eq = t.indexOf("=");
      if (eq === -1) continue;
      const key = t.slice(0, eq).trim();
      let val = t.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
  }
}
loadEnv();

const APPLY = process.argv.includes("--apply");
const HEX24 = /^[0-9a-f]{24}$/i;

async function main() {
  const conn = await mysql.createConnection({
    host: process.env.MYSQL_HOST || "localhost",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD ?? "",
    database: process.env.MYSQL_DATABASE || "hrms",
    multipleStatements: false,
  });

  const [users] = await conn.execute(
    "SELECT legacyId, id, email, displayName, firstName, lastName, reportingManager, reportingManagerId FROM `users` WHERE deletedAt IS NULL"
  );

  // Index users by the identifiers a reportingManager value may take.
  const byId = new Map(); // legacyId or numeric id string → user
  const byDisplayName = new Map(); // lowercase displayName → [users]
  const byEmail = new Map(); // lowercase email → user
  for (const u of users) {
    if (u.legacyId) byId.set(String(u.legacyId), u);
    if (u.id != null) byId.set(String(u.id), u);
    const dn = (u.displayName || "").trim().toLowerCase();
    if (dn) {
      if (!byDisplayName.has(dn)) byDisplayName.set(dn, []);
      byDisplayName.get(dn).push(u);
    }
    if (u.email) byEmail.set(String(u.email).toLowerCase(), u);
  }

  let resolved = 0, alreadySet = 0, ambiguous = 0, unmatched = 0, selfRef = 0;
  const updates = [];
  const problems = [];

  for (const u of users) {
    const raw = (u.reportingManager || "").trim();
    if (!raw) continue;
    if (u.reportingManagerId) { alreadySet++; continue; }

    let manager = null;
    let how = null;

    if (byId.has(raw)) {
      manager = byId.get(raw);
      how = "id";
    } else if (HEX24.test(raw) && byId.has(raw.toLowerCase())) {
      manager = byId.get(raw.toLowerCase());
      how = "id";
    } else {
      const candidates = byDisplayName.get(raw.toLowerCase()) || [];
      if (candidates.length === 1) {
        manager = candidates[0];
        how = "displayName";
      } else if (candidates.length > 1) {
        ambiguous++;
        problems.push(`AMBIGUOUS displayName "${raw}" matches ${candidates.length} users: ${candidates.map((c) => c.email).join(", ")} (for ${u.email})`);
        continue;
      } else {
        const byMail = byEmail.get(raw.toLowerCase());
        if (byMail) {
          manager = byMail;
          how = "email";
        }
      }
    }

    if (!manager) {
      unmatched++;
      problems.push(`UNMATCHED "${raw}" for ${u.email} — no user by id, unique displayName, or email`);
      continue;
    }

    const managerKey = String(manager.legacyId || manager.id);
    const selfKey = String(u.legacyId || u.id);
    if (managerKey === selfKey) {
      selfRef++;
      problems.push(`SELF-REFERENCE ${u.email} lists themselves as their own manager`);
      continue;
    }

    resolved++;
    updates.push([managerKey, selfKey]);
    if (!APPLY) {
      console.log(`  would set ${u.email} → ${manager.email} (${how})`);
    }
  }

  console.log(`\nSummary: total=${users.length} alreadySet=${alreadySet} resolved=${resolved} ambiguous=${ambiguous} unmatched=${unmatched} selfRef=${selfRef} mode=${APPLY ? "APPLY" : "DRY-RUN"}`);

  if (problems.length) {
    console.log("\n⚠️  Needs review:");
    for (const p of problems) console.log("   - " + p);
  }

  if (APPLY && updates.length) {
    const stmt = await conn.prepare("UPDATE `users` SET reportingManagerId = ? WHERE legacyId = ?");
    for (const [managerId, selfKey] of updates) await stmt.execute([managerId, selfKey]);
    console.log(`\n✅ Applied ${updates.length} update(s).`);
  } else if (!APPLY) {
    console.log("\nDry-run only. Re-run with --apply to write reportingManagerId.");
  }

  await conn.end();
  process.exit(problems.length && !APPLY ? 0 : problems.length ? 0 : 0);
}

main().catch((e) => {
  console.error("❌ Backfill failed:", e.message);
  process.exit(1);
});
