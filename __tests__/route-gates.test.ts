import { describe, it, expect } from "vitest";
import {
  ROLE_GATED_PAGES,
  STALENESS_PREFIX_ROLES,
  PROTECTED_HRMS_PREFIXES,
} from "@/lib/route-gates";
import { ROUTE_ACCESS } from "@/lib/rbac";

// ══════════════════════════════════════════════════════════════════
// Gate-consistency tests — guard the G11 fix (single source).
// lib/rbac.ts and proxy.ts must both derive from lib/route-gates.ts.
// ══════════════════════════════════════════════════════════════════

describe("route-gates single source (G11)", () => {
  it("rbac ROUTE_ACCESS is exactly the canonical table", () => {
    expect(ROUTE_ACCESS).toEqual(ROLE_GATED_PAGES as typeof ROUTE_ACCESS);
  });

  it("every role-gated page appears in the session-protected prefix list", () => {
    for (const path of Object.keys(ROLE_GATED_PAGES)) {
      expect(PROTECTED_HRMS_PREFIXES).toContain(path);
    }
  });

  it("the staleness gate covers every RESTRICTIVE dashboard prefix", () => {
    const stalenessPaths = STALENESS_PREFIX_ROLES.map(([p]) => p);
    // Only the role-gated dashboards need staleness recovery; shared pages
    // (open to all roles) and /hrms/employee have no restrictive gate.
    for (const path of ["/hrms/superadmin", "/hrms/hr-admin", "/hrms/manager"]) {
      expect(stalenessPaths).toContain(path);
    }
  });

  it("staleness gate roles are always a superset of the page gate roles", () => {
    for (const [prefix, roles] of STALENESS_PREFIX_ROLES) {
      const pageRoles = ROLE_GATED_PAGES[prefix];
      expect(pageRoles).toBeDefined();
      for (const r of pageRoles) expect(roles).toContain(r);
    }
  });

  it("no duplicate protected prefixes", () => {
    expect(new Set(PROTECTED_HRMS_PREFIXES).size).toBe(PROTECTED_HRMS_PREFIXES.length);
  });

  it("documents the deliberate /hrms/manager staleness exception", () => {
    const mgr = STALENESS_PREFIX_ROLES.find(([p]) => p === "/hrms/manager");
    // hr_admin/admin pass the staleness gate but NOT the page gate —
    // intentional (see lib/route-gates.ts comment).
    expect(mgr).toBeDefined();
    expect(mgr![1]).toContain("hr_admin");
    expect(ROLE_GATED_PAGES["/hrms/manager"]).not.toContain("hr_admin");
  });
});
