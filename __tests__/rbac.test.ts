import { describe, it, expect } from "vitest";
import {
  normalizeRole,
  hasPermission,
  hasRoleHierarchy,
  hasRoleLevel,
  canAccessRoute,
  ROLE_PERMISSIONS,
  PERMISSIONS,
} from "@/lib/rbac";

describe("normalizeRole (legacy map)", () => {
  it("maps legacy aliases to canonical roles", () => {
    expect(normalizeRole("hr")).toBe("hr_admin");
    expect(normalizeRole("admin")).toBe("hr_admin");
    expect(normalizeRole("finance")).toBe("finance_admin");
    expect(normalizeRole("lead")).toBe("team_lead");
    expect(normalizeRole("agent")).toBe("employee");
    expect(normalizeRole("support_manager")).toBe("manager");
  });

  it("passes through canonical roles and defaults unknowns to employee", () => {
    expect(normalizeRole("super_admin")).toBe("super_admin");
    expect(normalizeRole("MANAGER")).toBe("manager");
    expect(normalizeRole(undefined)).toBe("employee");
    expect(normalizeRole("wizards")).toBe("employee");
  });
});

describe("permission matrix", () => {
  it("super_admin holds every permission", () => {
    for (const key of Object.values(PERMISSIONS)) {
      expect(hasPermission("super_admin", key)).toBe(true);
    }
  });

  it("employee cannot approve leave or manage payroll", () => {
    expect(hasPermission("employee", PERMISSIONS.LEAVE_APPROVE)).toBe(false);
    expect(hasPermission("employee", PERMISSIONS.PAYROLL_PROCESS)).toBe(false);
    expect(hasPermission("employee", PERMISSIONS.EMPLOYEES_DELETE)).toBe(false);
  });

  it("manager can approve leave but not manage roles", () => {
    expect(hasPermission("manager", PERMISSIONS.LEAVE_APPROVE)).toBe(true);
    expect(hasPermission("manager", PERMISSIONS.ROLE_MANAGEMENT_EDIT)).toBe(false);
  });

  it("hr_admin is everything except role/permission management", () => {
    expect(hasPermission("hr_admin", PERMISSIONS.EMPLOYEES_DELETE)).toBe(true);
    expect(hasPermission("hr_admin", PERMISSIONS.ROLE_MANAGEMENT_CREATE)).toBe(false);
    expect(hasPermission("hr_admin", PERMISSIONS.PERMISSION_MANAGEMENT_EDIT)).toBe(false);
  });

  it("auditor has view-only payroll", () => {
    expect(hasPermission("auditor", PERMISSIONS.PAYROLL_VIEW)).toBe(true);
    expect(hasPermission("auditor", PERMISSIONS.PAYROLL_PROCESS)).toBe(false);
  });

  it("every role has a permission entry", () => {
    for (const role of ["super_admin", "hr_admin", "admin", "finance_admin", "recruiter", "auditor", "manager", "team_lead", "employee"]) {
      expect(Array.isArray(ROLE_PERMISSIONS[role as keyof typeof ROLE_PERMISSIONS])).toBe(true);
    }
  });
});

describe("role hierarchy", () => {
  it("super_admin outranks everything; employee is outranked by everything", () => {
    for (const role of ["hr_admin", "finance_admin", "manager", "employee"]) {
      expect(hasRoleHierarchy("super_admin", role)).toBe(true);
      expect(hasRoleHierarchy(role, "super_admin")).toBe(false);
    }
    expect(hasRoleHierarchy("manager", "employee")).toBe(true);
    expect(hasRoleHierarchy("employee", "manager")).toBe(false);
  });

  it("hasRoleLevel gates minimum levels", () => {
    expect(hasRoleLevel("hr_admin", "manager")).toBe(true);
    expect(hasRoleLevel("employee", "manager")).toBe(false);
  });
});

describe("canAccessRoute (page gates)", () => {
  it("super_admin can access everything", () => {
    expect(canAccessRoute("super_admin", "/hrms/superadmin/settings")).toBe(true);
  });

  it("employee is denied role-gated dashboards", () => {
    expect(canAccessRoute("employee", "/hrms/superadmin")).toBe(false);
    expect(canAccessRoute("employee", "/hrms/hr-admin/employees")).toBe(false);
  });

  it("prefix matching governs nested routes", () => {
    expect(canAccessRoute("manager", "/hrms/manager/approvals")).toBe(true);
    expect(canAccessRoute("employee", "/hrms/manager/approvals")).toBe(false);
  });

  it("shared pages stay open to all roles", () => {
    for (const role of ["super_admin", "hr_admin", "admin", "manager", "employee"]) {
      expect(canAccessRoute(role, "/hrms/leaves")).toBe(true);
      expect(canAccessRoute(role, "/hrms/employee")).toBe(true);
    }
  });

  it("workflow stays admin-band", () => {
    expect(canAccessRoute("manager", "/hrms/workflow")).toBe(false);
    expect(canAccessRoute("hr_admin", "/hrms/workflow")).toBe(true);
  });

  it("unlisted paths remain permissive (middleware is the authority)", () => {
    expect(canAccessRoute("employee", "/hrms/some-future-page")).toBe(true);
  });

  it("no role means no access", () => {
    expect(canAccessRoute(undefined, "/hrms/leaves")).toBe(false);
  });
});
