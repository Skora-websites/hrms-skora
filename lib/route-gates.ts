// ══════════════════════════════════════════════════════════════════
// Route Gates — SINGLE SOURCE for every role/route decision.
// ══════════════════════════════════════════════════════════════════
// Three consumers derive their tables from here so they can never drift:
//
//   1. lib/rbac.ts  → ROUTE_ACCESS (client guard + docs)
//   2. proxy.ts     → protectedHrmsRoutes (session-required prefixes)
//                     and PROTECTED_PREFIX_ROLES (role-staleness gate)
//   3. __tests__    → asserts rbac/proxy tables equal these constants
//
// Edge-safe: pure data, no imports. Do NOT add server-only dependencies.

// Roles allowed on shared pages (everything not role-gated below).
export const SHARED_HRMS_ROLES = [
  "super_admin",
  "hr_admin",
  "admin",
  "manager",
  "employee",
] as const;

// ── Role-gated dashboard prefixes ──────────────────────────────────
// Canonical page access. NOTE: /hrms/employee is intentionally open to all
// roles — it hosts the shared GPS punch card every dashboard embeds.
export const ROLE_GATED_PAGES: Record<string, string[]> = {
  "/hrms/superadmin": ["super_admin"],
  "/hrms/hr-admin": ["hr_admin", "admin"],
  "/hrms/manager": ["manager"],
  "/hrms/employee": [...SHARED_HRMS_ROLES],

  // ── Shared pages (open to every role) ──
  "/hrms/dashboard": [...SHARED_HRMS_ROLES],
  "/hrms/employees": [...SHARED_HRMS_ROLES],
  "/hrms/attendance": [...SHARED_HRMS_ROLES],
  "/hrms/leaves": [...SHARED_HRMS_ROLES],
  "/hrms/payroll": [...SHARED_HRMS_ROLES],
  "/hrms/organization": [...SHARED_HRMS_ROLES],
  "/hrms/documents": [...SHARED_HRMS_ROLES],
  "/hrms/assets": [...SHARED_HRMS_ROLES],
  "/hrms/holidays": [...SHARED_HRMS_ROLES],
  "/hrms/onboarding": [...SHARED_HRMS_ROLES],
  "/hrms/probation": [...SHARED_HRMS_ROLES],
  "/hrms/exit": [...SHARED_HRMS_ROLES],
  "/hrms/engage": [...SHARED_HRMS_ROLES],
  "/hrms/tasks": [...SHARED_HRMS_ROLES],
  "/hrms/tickets": [...SHARED_HRMS_ROLES],
  "/hrms/tests": [...SHARED_HRMS_ROLES],
  "/hrms/recruitment": [...SHARED_HRMS_ROLES],
  "/hrms/performance": [...SHARED_HRMS_ROLES],
  "/hrms/reports": [...SHARED_HRMS_ROLES],
  "/hrms/settings": [...SHARED_HRMS_ROLES],

  // ── Restricted shared pages ──
  "/hrms/workflow": ["super_admin", "hr_admin", "admin"],
};

// ── Role-staleness gate (proxy.ts) ─────────────────────────────────
// Semantics differ deliberately from ROLE_GATED_PAGES for /hrms/manager:
// the staleness gate must NOT bounce hr_admin/admin away from the manager
// prefix mid-session (they legitimately hold elevated roles; the page-level
// guard and API checks decide what they may actually do there).
export const STALENESS_PREFIX_ROLES: [string, string[]][] = [
  ["/hrms/superadmin", ["super_admin"]],
  ["/hrms/hr-admin", ["hr_admin", "admin"]],
  ["/hrms/manager", ["manager", "hr_admin", "admin"]],
];

// ── Session-required prefixes (proxy.ts) ───────────────────────────
// Every prefix below redirects unauthenticated visitors to /hrms/login.
// Derived from ROLE_GATED_PAGES plus the shared module pages.
export const PROTECTED_HRMS_PREFIXES: string[] = Array.from(
  new Set([
    ...Object.keys(ROLE_GATED_PAGES),
  "/hrms/tasks",
  "/hrms/tickets",
  "/hrms/employees",
  "/hrms/attendance",
  "/hrms/leaves",
  "/hrms/payroll",
  "/hrms/assets",
  "/hrms/holidays",
  "/hrms/documents",
  "/hrms/organization",
  "/hrms/settings",
  "/hrms/recruitment",
  "/hrms/performance",
  "/hrms/onboarding",
  "/hrms/probation",
  "/hrms/exit",
  "/hrms/engage",
  "/hrms/analytics",
  "/hrms/reports",
  "/hrms/force-change-password",
  "/hrms/access-denied",
  ])
);
