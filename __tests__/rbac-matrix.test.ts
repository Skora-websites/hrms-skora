import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";

// ══════════════════════════════════════════════════════════════════
// RBAC guard matrix (Phase 7) — static source analysis.
//
// A full HTTP matrix needs a running server (Playwright/API harness); this
// suite pins the FLOOR: which guard each sensitive route must declare. If a
// refactor downgrades a guard (e.g. requireHrLevel → requireAuth on
// payroll), this test fails before the change ships.
//
// Expected minimums derive from docs/permissions.md §4.
// ══════════════════════════════════════════════════════════════════

const ROOT = path.resolve(__dirname, "..");
const V2 = (p: string) => path.join(ROOT, "app", "api", "hrm", "v2", p, "route.ts");

function guardsOf(routePath: string): Set<string> {
  const file = V2(routePath);
  if (!existsSync(file)) return new Set(["__MISSING__"]);
  const src = readFileSync(file, "utf8");
  const found = new Set<string>();
  for (const g of ["requireSuperAdmin", "requireHrLevel", "requireAdmin", "requireAuth", "requirePermission"]) {
    if (src.includes(g)) found.add(g);
  }
  return found;
}

/** Minimum guard that MUST appear somewhere in the route file. */
const MATRIX: Record<string, { min: string; why: string }> = {
  // ── super-admin only ──
  tenants: { min: "requireSuperAdmin", why: "tenant management is CEO-only" },
  escalations: { min: "requireSuperAdmin", why: "escalation decisions are CEO-only" },

  // ── HR-level (CEO + HR admins; managers excluded) ──
  "onboarding/reveal": { min: "requireHrLevel", why: "PII reveal is the most sensitive read (S3)" },
  "cron/run": { min: "requireHrLevel", why: "manual cron trigger is HR-level" },
  payroll: { min: "requireHrLevel", why: "payroll mutation paths are HR-level; approve_run adds finance gate in-handler" },

  // ── admin-band ( managers allowed for scoped reads) ──
  employees: { min: "requireAdmin", why: "employee create/delete is an HR function" },
  users: { min: "requireAdmin", why: "role/status changes are CEO-only via in-handler gate" },
  recruitment: { min: "requireAdmin", why: "candidate PII must not leak to employees (prior audit closure)" },
  probation: { min: "requireAdmin", why: "probation records are HR-scope" },
  exit: { min: "requireAdmin", why: "exit management is HR-scope" },
  documents: { min: "requireAdmin", why: "document verification is HR-scope" },

  // ── authenticated (data scoping happens in-handler) ──
  leaves: { min: "requireAuth", why: "employees apply; scoping by reporting line in-handler" },
  attendance: { min: "requireAuth", why: "punch card is universal" },
  tickets: { min: "requireAuth", why: "any employee can raise tickets" },
  "audit-logs": { min: "requireAuth", why: "audit logs are CEO/auditor-only — enforced IN-HANDLER (see below)" },
};

/** Routes whose role restriction lives in the handler body, not the guard. */
const IN_HANDLER_ROLE_CHECKS: Record<string, RegExp> = {
  // Audit log review must stay CEO + auditor (docs/permissions.md §2): HR
  // admins are the subject of many audit rows and must not review their own
  // trail. If someone relaxes this list, this test fails.
  "audit-logs": /super_admin["']?\s*,\s*["']?auditor/,
};

describe("RBAC guard matrix (static floor)", () => {
  for (const [route, { min, why }] of Object.entries(MATRIX)) {
    it(`${route} declares at least ${min} (${why})`, () => {
      const guards = guardsOf(route);
      expect(guards.has("__MISSING__"), `route file missing: app/api/hrm/v2/${route}/route.ts`).toBe(false);
      expect(guards.has(min), `expected ${min} in app/api/hrm/v2/${route}/route.ts; found: ${[...guards].join(", ")}`).toBe(true);
    });
  }

  for (const [route, pattern] of Object.entries(IN_HANDLER_ROLE_CHECKS)) {
    it(`${route} keeps its in-handler role restriction`, () => {
      const file = V2(route);
      expect(existsSync(file)).toBe(true);
      expect(readFileSync(file, "utf8")).toMatch(pattern);
    });
  }

  it("no route file uses a weaker guard than requireAuth", () => {
    // Every v2 route file must import at least one guard from lib/api-auth.
    const dir = path.join(ROOT, "app", "api", "hrm", "v2");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name === "route.ts") files.push(p);
      }
    };
    walk(dir);
    expect(files.length).toBeGreaterThan(50);
    const guardless: string[] = [];
    // Allowlist: the seed endpoint is an intentionally-disabled stub (410, no
    // DB access) — verified in Phase 1 of the audit. Add nothing else here
    // without an explicit security review (docs/security.md).
    const ALLOWLIST = new Set([path.join(ROOT, "app", "api", "hrm", "v2", "seed", "route.ts")]);
    for (const f of files) {
      if (ALLOWLIST.has(f)) continue;
      const src = readFileSync(f, "utf8");
      if (!/requireSuperAdmin|requireHrLevel|requireAdmin|requireAuth|requirePermission/.test(src)) {
        guardless.push(path.relative(ROOT, f));
      }
    }
    expect(guardless, `routes without any auth guard: ${guardless.join(", ")}`).toEqual([]);
  });
});
