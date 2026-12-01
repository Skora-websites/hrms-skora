"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import {
  Shield,
  Users,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Search,
  Save,
  Plus,
  ChevronDown,
  Key,
  Sliders,
  X,
  Layers,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { ROLE_LABELS, type Role } from "@/lib/rbac";

interface RoleItem {
  key: string;
  label: string;
  level: number;
  permissions: string[];
  permissionCount: number;
  isSystem: boolean;
  isCustom: boolean;
  firestoreId?: string;
}

interface PermissionChild {
  key: string;
  label: string;
  group: string;
}

interface PermissionGroup {
  key: string;
  label: string;
  children: PermissionChild[];
}

interface UserRecord {
  id: string;
  email: string;
  displayName: string;
  role: string;
  department: string;
  designation: string;
  employeeCode: string;
  status: string;
}

interface RouteAccessItem {
  route: string;
  permission: string;
}

interface AuditLogItem {
  id?: string;
  action: string;
  details?: string;
  performedByName?: string;
  createdAt?: string;
}

export default function RolesAndPermissionsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // PWA: Track when user returns to refresh data
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        // Could trigger data refresh here if needed
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);
  const [roles, setRoles] = useState<RoleItem[]>([]);
  const [permissionGroups, setPermissionGroups] = useState<PermissionGroup[]>([]);
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [routeAccess, setRouteAccess] = useState<RouteAccessItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  const [selectedRoleKey, setSelectedRoleKey] = useState<string>("hr_admin");
  const [selectedPermissions, setSelectedPermissions] = useState<Set<string>>(new Set());
  const [originalPermissions, setOriginalPermissions] = useState<Set<string>>(new Set());

  // Views & Filters
  const [activeTab, setActiveTab] = useState<"matrix" | "users" | "routes" | "audit">("matrix");
  const [permissionSearch, setPermissionSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set());

  // User tab filters
  const [userSearch, setUserSearch] = useState("");
  const [userRoleFilter, setUserRoleFilter] = useState<string>("all");
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newRoleName, setNewRoleName] = useState("");
  const [newRoleDisplayName, setNewRoleDisplayName] = useState("");
  const [newRoleDescription, setNewRoleDescription] = useState("");
  const [newRoleTemplate, setNewRoleTemplate] = useState("employee");

  const [toast, setToast] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const showToast = (type: "success" | "error", text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  const loadData = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      const res = await fetch("/api/auth/permissions");
      if (!res.ok) throw new Error("Failed to load permissions configuration");
      const json = await res.json();
      const d = json.data;
      if (d) {
        setRoles(d.roles || []);
        setPermissionGroups(d.permissionGroups || []);
        setUsers(d.users || []);
        setRouteAccess(d.routeAccess || []);
        setAuditLogs(d.auditLogs || []);

        // Expand all permission categories by default
        if (d.permissionGroups) {
          setExpandedCategories(new Set(d.permissionGroups.map((g: PermissionGroup) => g.key)));
        }

        // Initialize selected role permissions
        const currentRole = (d.roles || []).find((r: RoleItem) => r.key === selectedRoleKey) || (d.roles || [])[0];
        if (currentRole) {
          setSelectedRoleKey(currentRole.key);
          const perms = new Set<string>(currentRole.permissions || []);
          setSelectedPermissions(perms);
          setOriginalPermissions(new Set(perms));
        }
      }
    } catch (err: unknown) {
      showToast("error", err instanceof Error ? err.message : "Error loading roles and permissions");
    } finally {
      setLoading(false);
    }
  }, [selectedRoleKey]);

  useEffect(() => {
    // Mount-time data fetch: setState calls inside loadData run after the
    // await, so this is a subscription-style effect, not a cascading render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadData(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);

  // When selected role changes, populate permissions
  const handleSelectRole = (roleKey: string) => {
    setSelectedRoleKey(roleKey);
    const found = roles.find((r) => r.key === roleKey);
    if (found) {
      const perms = new Set<string>(found.permissions || []);
      setSelectedPermissions(perms);
      setOriginalPermissions(new Set(perms));
    }
  };

  const activeRole = useMemo(() => {
    return roles.find((r) => r.key === selectedRoleKey);
  }, [roles, selectedRoleKey]);

  const isSuperAdminRole = selectedRoleKey === "super_admin";

  const isDirty = useMemo(() => {
    if (selectedPermissions.size !== originalPermissions.size) return true;
    for (const p of selectedPermissions) {
      if (!originalPermissions.has(p)) return true;
    }
    return false;
  }, [selectedPermissions, originalPermissions]);

  // Toggle single permission
  const togglePermission = (permKey: string) => {
    if (isSuperAdminRole) return;
    setSelectedPermissions((prev) => {
      const next = new Set(prev);
      if (next.has(permKey)) next.delete(permKey);
      else next.add(permKey);
      return next;
    });
  };

  // Toggle category
  const toggleCategory = (groupKey: string) => {
    if (isSuperAdminRole) return;
    const group = permissionGroups.find((g) => g.key === groupKey);
    if (!group) return;

    const childKeys = group.children.map((c) => c.key);
    const allSelected = childKeys.every((k) => selectedPermissions.has(k));

    setSelectedPermissions((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        childKeys.forEach((k) => next.delete(k));
      } else {
        childKeys.forEach((k) => next.add(k));
      }
      return next;
    });
  };

  const grantAll = () => {
    if (isSuperAdminRole) return;
    const all = new Set<string>();
    permissionGroups.forEach((g) => g.children.forEach((c) => all.add(c.key)));
    setSelectedPermissions(all);
  };

  const revokeAll = () => {
    if (isSuperAdminRole) return;
    setSelectedPermissions(new Set());
  };

  const resetToDefault = () => {
    setSelectedPermissions(new Set(originalPermissions));
  };

  // Save permissions for selected role
  const handleSavePermissions = async () => {
    if (isSuperAdminRole) return;

    setSaving(true);
    try {
      const permsArray = Array.from(selectedPermissions);
      const res = await fetch("/api/auth/permissions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: selectedRoleKey,
          permissions: permsArray,
        }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || "Failed to update role permissions");
      }

      setOriginalPermissions(new Set(selectedPermissions));

      // Update role list state
      setRoles((prev) =>
        prev.map((r) =>
          r.key === selectedRoleKey
            ? { ...r, permissions: permsArray, permissionCount: permsArray.length }
            : r
        )
      );

      showToast("success", `Permissions saved successfully for role: ${activeRole?.label || selectedRoleKey}`);
    } catch (err: unknown) {
      showToast("error", err instanceof Error ? err.message : "Failed to save permissions");
    } finally {
      setSaving(false);
    }
  };

  // Create custom role
  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();


    const slug = newRoleName.trim().toLowerCase().replace(/\s+/g, "_");
    if (!slug || !newRoleDisplayName.trim()) {
      showToast("error", "Role identifier and display name are required");
      return;
    }

    // Get template permissions
    const templateRole = roles.find((r) => r.key === newRoleTemplate);
    const basePerms = templateRole ? templateRole.permissions : [];

    setSaving(true);
    try {
      const res = await fetch("/api/auth/permissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_role",
          name: slug,
          displayName: newRoleDisplayName.trim(),
          description: newRoleDescription.trim(),
          permissions: basePerms,
        }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || "Failed to create custom role");
      }

      const json = await res.json();
      const created = json.data;

      setRoles((prev) => [...prev, created]);
      setSelectedRoleKey(created.key);
      setSelectedPermissions(new Set(created.permissions));
      setOriginalPermissions(new Set(created.permissions));

      setShowCreateModal(false);
      setNewRoleName("");
      setNewRoleDisplayName("");
      setNewRoleDescription("");

      showToast("success", `Custom role "${created.label}" created successfully!`);
    } catch (err: unknown) {
      showToast("error", err instanceof Error ? err.message : "Failed to create custom role");
    } finally {
      setSaving(false);
    }
  };

  // Assign user to role
  const handleAssignUserRole = async (userId: string, targetRole: string, userEmail: string) => {


    setUpdatingUserId(userId);
    try {
      const res = await fetch("/api/auth/permissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "assign_role",
          userId,
          role: targetRole,
          userEmail,
        }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || "Failed to assign role to user");
      }

      setUsers((prev) =>
        prev.map((u) => (u.id === userId || u.email === userEmail ? { ...u, role: targetRole } : u))
      );

      showToast("success", `Updated role for ${userEmail || userId} to ${ROLE_LABELS[targetRole as Role] || targetRole}`);
    } catch (err: unknown) {
      showToast("error", err instanceof Error ? err.message : "Failed to update user role");
    } finally {
      setUpdatingUserId(null);
    }
  };

  // Filtered permission categories
  const filteredGroups = useMemo(() => {
    return permissionGroups
      .filter((group) => {
        if (categoryFilter !== "all" && group.key !== categoryFilter) return false;
        if (!permissionSearch.trim()) return true;
        const q = permissionSearch.toLowerCase();
        const groupMatch = group.label.toLowerCase().includes(q);
        const childMatch = group.children.some(
          (c) => c.label.toLowerCase().includes(q) || c.key.toLowerCase().includes(q)
        );
        return groupMatch || childMatch;
      })
      .map((group) => {
        if (!permissionSearch.trim()) return group;
        const q = permissionSearch.toLowerCase();
        return {
          ...group,
          children: group.children.filter(
            (c) =>
              c.label.toLowerCase().includes(q) ||
              c.key.toLowerCase().includes(q) ||
              group.label.toLowerCase().includes(q)
          ),
        };
      });
  }, [permissionGroups, categoryFilter, permissionSearch]);

  // Filtered users
  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      if (userRoleFilter !== "all" && u.role !== userRoleFilter) return false;
      if (!userSearch.trim()) return true;
      const q = userSearch.toLowerCase();
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.department.toLowerCase().includes(q) ||
        u.employeeCode.toLowerCase().includes(q)
      );
    });
  }, [users, userRoleFilter, userSearch]);

  // Role user count map
  const roleUserCount = useMemo(() => {
    const map: Record<string, number> = {};
    users.forEach((u) => {
      map[u.role] = (map[u.role] || 0) + 1;
    });
    return map;
  }, [users]);

  return (
    <AppShell title="Roles & Permissions Governance">
      {/* Toast Alert */}
      {toast && (
        <div className="fixed top-20 right-4 z-50 animate-in slide-in-from-top duration-300">
          <div
            className={`flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-lg border text-xs font-semibold ${
              toast.type === "success"
                ? "bg-emerald-50 dark:bg-emerald-950/80 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
                : "bg-rose-50 dark:bg-rose-950/80 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200"
            }`}
          >
            {toast.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
            )}
            <span>{toast.text}</span>
          </div>
        </div>
      )}

      {/* Header Bar */}
      <div className="pb-4 border-b border-border/70 mb-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 sm:h-12 sm:w-12 rounded-2xl bg-gradient-to-tr from-primary to-primary/80 flex items-center justify-center text-white shadow-sm shrink-0">
              <Shield className="h-5 w-5 sm:h-6 sm:w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg sm:text-2xl font-black tracking-tight text-foreground">
                  Roles & Permissions Governance
                </h1>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary/10 text-primary border border-primary/20">
                  RBAC Console
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Centralized access control: configure granular permissions per role and assign roles to users
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-primary text-primary-foreground hover:bg-primary/90 transition-all shadow-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create Custom Role</span>
            </button>

            <button
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-border bg-card hover:bg-accent transition-all text-muted-foreground hover:text-foreground"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </div>

        {/* View Tabs Bar */}
        <div className="flex items-center gap-1.5 mt-4 border-b border-border/40 pb-0 overflow-x-auto no-scrollbar">
          <button
            onClick={() => setActiveTab("matrix")}
            className={`flex items-center gap-2 px-3.5 py-2 text-xs font-bold rounded-t-xl border-b-2 transition-all shrink-0 ${
              activeTab === "matrix"
                ? "border-primary text-primary bg-primary/5"
                : "border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/40"
            }`}
          >
            <Key className="h-3.5 w-3.5" />
            <span>Roles & Permissions Matrix</span>
            <span className="px-1.5 py-0.2 rounded-md text-[10px] bg-muted text-foreground">
              {roles.length} Roles
            </span>
          </button>

          <button
            onClick={() => setActiveTab("users")}
            className={`flex items-center gap-2 px-3.5 py-2 text-xs font-bold rounded-t-xl border-b-2 transition-all shrink-0 ${
              activeTab === "users"
                ? "border-primary text-primary bg-primary/5"
                : "border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/40"
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span>User Role Assignment</span>
            <span className="px-1.5 py-0.2 rounded-md text-[10px] bg-muted text-foreground">
              {users.length} Users
            </span>
          </button>

          <button
            onClick={() => setActiveTab("routes")}
            className={`flex items-center gap-2 px-3.5 py-2 text-xs font-bold rounded-t-xl border-b-2 transition-all shrink-0 ${
              activeTab === "routes"
                ? "border-primary text-primary bg-primary/5"
                : "border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/40"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>Route Security Gates</span>
          </button>

          <button
            onClick={() => setActiveTab("audit")}
            className={`flex items-center gap-2 px-3.5 py-2 text-xs font-bold rounded-t-xl border-b-2 transition-all shrink-0 ${
              activeTab === "audit"
                ? "border-primary text-primary bg-primary/5"
                : "border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/40"
            }`}
          >
            <Sliders className="h-3.5 w-3.5" />
            <span>Audit Trail</span>
          </button>
        </div>
      </div>

      {/* VIEW 1: ROLES & PERMISSIONS MATRIX */}
      {activeTab === "matrix" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Column: Roles List */}
          <div className="lg:col-span-4 space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Configured Roles ({roles.length})
              </span>
              <span className="text-[11px] text-muted-foreground">Select to edit</span>
            </div>

            <div className="space-y-2 max-h-[calc(100vh-280px)] overflow-y-auto pr-1">
              {roles.map((r) => {
                const isSelected = r.key === selectedRoleKey;
                const members = roleUserCount[r.key] || 0;
                return (
                  <div
                    key={r.key}
                    onClick={() => handleSelectRole(r.key)}
                    className={`p-3.5 rounded-2xl border transition-all cursor-pointer relative group ${
                      isSelected
                        ? "bg-primary/5 border-primary shadow-xs ring-1 ring-primary/30"
                        : "bg-card border-border/80 hover:border-primary/40 hover:bg-muted/30"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <div className="flex items-center gap-2">
                        <div
                          className={`h-7 w-7 rounded-xl flex items-center justify-center font-bold text-xs ${
                            r.key === "super_admin"
                              ? "bg-purple-500/10 text-purple-600 dark:text-purple-400"
                              : r.key === "hr_admin" || r.key === "admin"
                              ? "bg-blue-500/10 text-blue-600 dark:text-blue-400"
                              : r.key === "manager"
                              ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                              : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                          }`}
                        >
                          {r.label.charAt(0)}
                        </div>
                        <div>
                          <h3 className="text-xs font-bold text-foreground flex items-center gap-1.5">
                            {r.label}
                            {r.isCustom && (
                              <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-amber-500/10 text-amber-600 border border-amber-500/20">
                                Custom
                              </span>
                            )}
                          </h3>
                          <span className="text-[10px] text-muted-foreground font-mono">
                            {r.key}
                          </span>
                        </div>
                      </div>

                      <div className="text-right">
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-muted text-muted-foreground">
                          Lvl {r.level}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-muted-foreground mt-2 pt-2 border-t border-border/40">
                      <span>{members} user{members === 1 ? "" : "s"}</span>
                      <span className="font-semibold text-foreground">
                        {r.key === "super_admin" ? "All Permissions" : `${r.permissionCount || 0} Permissions`}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Column: Permission Matrix Editor */}
          <div className="lg:col-span-8 space-y-4">
            {activeRole && (
              <div className="rounded-2xl border border-border bg-card p-4 sm:p-5 shadow-xs">
                {/* Role Header & Actions */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-border/60">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base sm:text-lg font-black text-foreground">
                        {activeRole.label}
                      </h2>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary/10 text-primary border border-primary/20">
                        {activeRole.isSystem ? "System Role" : "Custom Role"}
                      </span>
                      {isSuperAdminRole && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20">
                          Root Access (Immutable)
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {isSuperAdminRole
                        ? "Super Admin holds permanent root authorization across all modules. Permissions cannot be removed."
                        : `Configured permissions: ${selectedPermissions.size} granted`}
                    </p>
                  </div>

                  {!isSuperAdminRole && (
                    <div className="flex items-center gap-2 shrink-0">
                      {isDirty && (
                        <button
                          onClick={resetToDefault}
                          className="px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-border text-muted-foreground hover:bg-muted transition-all"
                        >
                          Discard
                        </button>
                      )}

                      <button
                        onClick={handleSavePermissions}
                        disabled={saving || !isDirty}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all shadow-xs ${
                          isDirty
                            ? "bg-primary text-primary-foreground hover:bg-primary/90"
                            : "bg-muted text-muted-foreground opacity-60 cursor-not-allowed"
                        }`}
                      >
                        <Save className={`h-3.5 w-3.5 ${saving ? "animate-spin" : ""}`} />
                        <span>{saving ? "Saving..." : isDirty ? "Save Changes" : "Saved"}</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Bulk Selection Controls */}
                {!isSuperAdminRole && (
                  <div className="flex flex-wrap items-center justify-between gap-2.5 py-3 border-b border-border/40 text-xs">
                    <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                      <div className="relative flex-1">
                        <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                        <input
                          type="text"
                          value={permissionSearch}
                          onChange={(e) => setPermissionSearch(e.target.value)}
                          placeholder="Search permissions..."
                          className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-border bg-background text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-1 focus:ring-primary"
                        />
                      </div>

                      <select
                        value={categoryFilter}
                        onChange={(e) => setCategoryFilter(e.target.value)}
                        className="px-2.5 py-1.5 rounded-xl border border-border bg-background text-xs text-foreground focus:outline-hidden"
                      >
                        <option value="all">All Modules</option>
                        {permissionGroups.map((g) => (
                          <option key={g.key} value={g.key}>
                            {g.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={grantAll}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-primary/10 text-primary hover:bg-primary/20 transition-all"
                      >
                        Grant All
                      </button>
                      <button
                        onClick={revokeAll}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 transition-all"
                      >
                        Revoke All
                      </button>
                    </div>
                  </div>
                )}

                {/* Permission Groups Accordion / List */}
                <div className="space-y-3 mt-4 max-h-[calc(100vh-420px)] overflow-y-auto pr-1">
                  {filteredGroups.map((group) => {
                    const isExpanded = expandedCategories.has(group.key);
                    const childKeys = group.children.map((c) => c.key);
                    const selectedCount = childKeys.filter((k) =>
                      isSuperAdminRole ? true : selectedPermissions.has(k)
                    ).length;
                    const allSelected = selectedCount === childKeys.length && childKeys.length > 0;

                    return (
                      <div
                        key={group.key}
                        className="rounded-xl border border-border/70 bg-card/60 overflow-hidden"
                      >
                        <div className="flex items-center justify-between p-3 bg-muted/20 hover:bg-muted/40 transition-colors">
                          <div
                            onClick={() => {
                              setExpandedCategories((prev) => {
                                const next = new Set(prev);
                                if (next.has(group.key)) next.delete(group.key);
                                else next.add(group.key);
                                return next;
                              });
                            }}
                            className="flex items-center gap-2 cursor-pointer flex-1"
                          >
                            <ChevronDown
                              className={`h-4 w-4 text-muted-foreground transition-transform ${
                                isExpanded ? "" : "-rotate-90"
                              }`}
                            />
                            <h4 className="text-xs font-bold text-foreground">{group.label}</h4>
                            <span className="px-1.5 py-0.2 rounded-md text-[10px] font-semibold bg-muted text-muted-foreground">
                              {selectedCount} / {childKeys.length}
                            </span>
                          </div>

                          {!isSuperAdminRole && (
                            <button
                              type="button"
                              onClick={() => toggleCategory(group.key)}
                              className="text-[11px] font-semibold text-primary hover:underline px-2 py-0.5"
                            >
                              {allSelected ? "Deselect All" : "Select All"}
                            </button>
                          )}
                        </div>

                        {isExpanded && (
                          <div className="p-3 border-t border-border/40 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            {group.children.map((child) => {
                              const isChecked = isSuperAdminRole ? true : selectedPermissions.has(child.key);
                              return (
                                <label
                                  key={child.key}
                                  className={`flex items-start gap-2.5 p-2 rounded-xl border transition-all ${
                                    isChecked
                                      ? "bg-primary/5 border-primary/40 text-foreground"
                                      : "bg-background border-border/50 text-muted-foreground hover:border-border"
                                  } ${isSuperAdminRole ? "cursor-default" : "cursor-pointer"}`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    disabled={isSuperAdminRole}
                                    onChange={() => togglePermission(child.key)}
                                    className="mt-0.5 h-4 w-4 rounded border-border text-primary focus:ring-primary shrink-0"
                                  />
                                  <div className="min-w-0">
                                    <div className="text-xs font-semibold leading-tight">
                                      {child.label}
                                    </div>
                                    <div className="text-[10px] font-mono text-muted-foreground truncate mt-0.5">
                                      {child.key}
                                    </div>
                                  </div>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 2: USER ROLE ASSIGNMENT */}
      {activeTab === "users" && (
        <div className="space-y-4">
          {/* User Filter & Search Bar */}
          <div className="p-4 rounded-2xl border border-border bg-card flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 shadow-xs">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search employee by name, email, code or department..."
                className="w-full pl-9 pr-4 py-2 rounded-xl border border-border bg-background text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-1 focus:ring-primary"
              />
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground shrink-0">Filter Role:</span>
              <select
                value={userRoleFilter}
                onChange={(e) => setUserRoleFilter(e.target.value)}
                className="px-3 py-2 rounded-xl border border-border bg-background text-xs text-foreground focus:outline-hidden"
              >
                <option value="all">All Roles ({users.length})</option>
                {roles.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.label} ({roleUserCount[r.key] || 0})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* User Table */}
          <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/40 text-muted-foreground text-[11px] font-bold uppercase tracking-wider border-b border-border/60">
                  <tr>
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4">Department / Designation</th>
                    <th className="py-3 px-4">Current Role</th>
                    <th className="py-3 px-4">Account Status</th>
                    <th className="py-3 px-4 text-right">Assign Role</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40">
                  {filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-muted-foreground text-xs">
                        No employees found matching filter criteria.
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map((u) => {
                      const isUpdating = updatingUserId === u.id;
                      return (
                        <tr key={u.id} className="hover:bg-muted/20 transition-colors">
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2.5">
                              <div className="h-8 w-8 rounded-xl bg-primary/10 text-primary font-black flex items-center justify-center shrink-0">
                                {u.displayName.charAt(0).toUpperCase()}
                              </div>
                              <div>
                                <div className="font-bold text-foreground flex items-center gap-1.5">
                                  <span>{u.displayName}</span>
                                </div>
                                <div className="text-[11px] text-muted-foreground">
                                  {u.email} • <span className="font-mono">{u.employeeCode}</span>
                                </div>
                              </div>
                            </div>
                          </td>

                          <td className="py-3 px-4">
                            <div className="font-semibold text-foreground">{u.department}</div>
                            <div className="text-[11px] text-muted-foreground">{u.designation}</div>
                          </td>

                          <td className="py-3 px-4">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                u.role === "super_admin"
                                  ? "bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20"
                                  : u.role === "hr_admin" || u.role === "admin"
                                  ? "bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20"
                                  : u.role === "manager"
                                  ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20"
                                  : "bg-slate-500/10 text-slate-700 dark:text-slate-300 border border-slate-500/20"
                              }`}
                            >
                              <Shield className="h-3 w-3" />
                              <span>{ROLE_LABELS[u.role as Role] || u.role}</span>
                            </span>
                          </td>

                          <td className="py-3 px-4">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                u.status === "active"
                                  ? "bg-emerald-500/10 text-emerald-600"
                                  : "bg-rose-500/10 text-rose-600"
                              }`}
                            >
                              <span className="h-1.5 w-1.5 rounded-full bg-current" />
                              <span className="capitalize">{u.status}</span>
                            </span>
                          </td>

                          <td className="py-3 px-4 text-right">
                            <select
                              value={u.role}
                              disabled={isUpdating}
                              onChange={(e) => handleAssignUserRole(u.id, e.target.value, u.email)}
                              className="px-2.5 py-1.5 rounded-xl border border-border bg-background text-xs font-semibold text-foreground focus:outline-hidden focus:ring-1 focus:ring-primary"
                            >
                              {roles.map((r) => (
                                <option key={r.key} value={r.key}>
                                  {r.label}
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 3: ROUTE SECURITY GATES */}
      {activeTab === "routes" && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl border border-border bg-card">
            <h3 className="text-sm font-bold text-foreground">Route-Level Middleware & RBAC Gates</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Authoritative client & server-side navigation mapping. Each page checks role access prior to rendering.
            </p>
          </div>

          <div className="rounded-2xl border border-border bg-card overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/40 text-muted-foreground text-[11px] font-bold uppercase tracking-wider border-b border-border/60">
                <tr>
                  <th className="py-3 px-4">Protected Route</th>
                  <th className="py-3 px-4">Required Permission</th>
                  <th className="py-3 px-4">Allowed Roles</th>
                  <th className="py-3 px-4 text-right">Guard Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40 font-mono">
                {routeAccess.map((ra) => (
                  <tr key={ra.route} className="hover:bg-muted/20">
                    <td className="py-2.5 px-4 font-bold text-foreground font-sans">{ra.route}</td>
                    <td className="py-2.5 px-4 text-primary">{ra.permission}</td>
                    <td className="py-2.5 px-4 text-muted-foreground font-sans">
                      {ra.route.includes("superadmin")
                        ? "CEO / Super Admin, Admin"
                        : ra.route.includes("hr-admin")
                        ? "HR Admin, Admin, CEO"
                        : ra.route.includes("manager")
                        ? "Manager, HR Admin, Admin, CEO"
                        : "All Authorized Roles"}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-600 font-sans">
                        Enforced
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VIEW 4: AUDIT TRAIL */}
      {activeTab === "audit" && (
        <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-foreground">Role & Permission Audit Trail</h3>
            <span className="text-xs text-muted-foreground">{auditLogs.length} events logged</span>
          </div>

          {auditLogs.length === 0 ? (
            <p className="text-xs text-muted-foreground py-6 text-center">
              No recent permission modifications or role changes recorded.
            </p>
          ) : (
            <div className="space-y-2">
              {auditLogs.map((log, idx) => (
                <div
                  key={log.id || idx}
                  className="p-3 rounded-xl border border-border/70 bg-background flex items-start justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="font-bold text-foreground">{log.details || log.action}</div>
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                      Performed by: <span className="font-semibold">{log.performedByName || "Super Admin"}</span>
                    </div>
                  </div>
                  <span className="text-[10px] text-muted-foreground shrink-0 font-mono">
                    {log.createdAt ? new Date(log.createdAt).toLocaleString() : "Recently"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* CREATE CUSTOM ROLE MODAL */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-card border border-border rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div className="flex items-center gap-2">
                <Shield className="h-5 w-5 text-primary" />
                <h3 className="text-base font-bold text-foreground">Create Custom Role</h3>
              </div>
              <button
                onClick={() => setShowCreateModal(false)}
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateRole} className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-foreground block mb-1">Role Key (Identifier)</label>
                <input
                  type="text"
                  required
                  value={newRoleName}
                  onChange={(e) => setNewRoleName(e.target.value)}
                  placeholder="e.g. finance_lead, it_auditor"
                  className="w-full px-3 py-2 rounded-xl border border-border bg-background text-foreground focus:ring-1 focus:ring-primary"
                />
                <span className="text-[10px] text-muted-foreground mt-0.5 block">
                  Unique internal code name. Lowercase alphanumeric with underscores.
                </span>
              </div>

              <div>
                <label className="font-bold text-foreground block mb-1">Display Label</label>
                <input
                  type="text"
                  required
                  value={newRoleDisplayName}
                  onChange={(e) => setNewRoleDisplayName(e.target.value)}
                  placeholder="e.g. Finance Lead, IT Auditor"
                  className="w-full px-3 py-2 rounded-xl border border-border bg-background text-foreground focus:ring-1 focus:ring-primary"
                />
              </div>

              <div>
                <label className="font-bold text-foreground block mb-1">Description</label>
                <textarea
                  rows={2}
                  value={newRoleDescription}
                  onChange={(e) => setNewRoleDescription(e.target.value)}
                  placeholder="Responsibilities and access scope..."
                  className="w-full px-3 py-2 rounded-xl border border-border bg-background text-foreground focus:ring-1 focus:ring-primary"
                />
              </div>

              <div>
                <label className="font-bold text-foreground block mb-1">
                  Base Permission Template
                </label>
                <select
                  value={newRoleTemplate}
                  onChange={(e) => setNewRoleTemplate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-border bg-background text-foreground"
                >
                  {roles.map((r) => (
                    <option key={r.key} value={r.key}>
                      Clone from {r.label} ({r.permissionCount} permissions)
                    </option>
                  ))}
                </select>
                <span className="text-[10px] text-muted-foreground mt-0.5 block">
                  You can further customize and grant/revoke individual permissions after creation.
                </span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-3 py-1.5 rounded-xl border border-border text-muted-foreground hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-1.5 rounded-xl bg-primary text-primary-foreground font-bold hover:bg-primary/90"
                >
                  {saving ? "Creating..." : "Create Role"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
