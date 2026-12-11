import "server-only";
import { cache } from "react";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getDb } from "@/lib/db/mysql";
import { verifyCookieValue } from "@/lib/edge-cookies";
import { normalizeRole, hasPermission, hasRoleLevel, type PermissionKey } from "@/lib/rbac";
import { ObjectId } from "@/lib/db/mysql";
import { logger } from "@/lib/logger";

// ΓöÇΓöÇ Types ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ

export interface AuthenticatedRequest {
  userId: string;
  role: string;
  isAuthenticated: true;
}

export interface ApiAuthResult {
  userId: string;
  role: string;
  tenantId: string;
  /** Raw session token — lets handlers revoke sessions (e.g. on password change). */
  token: string;
  /** True while the account is fenced behind a forced password change. */
  mustChangePassword: boolean;
}

interface SessionInfo {
  userId: string;
  role: string;
  tenantId: string;
  token: string;
  /** True while the account is fenced behind a forced password change. */
  mustChangePassword: boolean;
}

const DEFAULT_TENANT_ID = process.env.DEFAULT_TENANT_ID || "default";

// ΓöÇΓöÇ Session Verification ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ

/**
 * Verify the session cookie by looking up the token in MongoDB.
 * Returns null if not authenticated.
 */
const verifySession = cache(async (): Promise<SessionInfo | null> => {
  const cookieStore = await cookies();
  const rawCookie = cookieStore.get("session")?.value;
  if (!rawCookie) return null;

  try {
    // The cookie is "<token>.<hmac>" — verify the signature, then look up the
    // RAW token. A direct comparison against the signed blob never matches,
    // which used to 401 every authenticated API request.
    const sessionToken = await verifyCookieValue(rawCookie);
    if (!sessionToken) return null;

    const db = await getDb();
    if (!db) return null;

    // Find session in MongoDB
    const session = await db.collection("sessions").findOne({
      token: sessionToken,
      expiresAt: { $gt: new Date() },
    });
    if (!session) return null;

    // Look up user
    const user = await db.collection("users").findOne({
      _id: new ObjectId(session.userId),
    });
    if (!user) return null;

    // F4: status was previously checked only at login — a user disabled
    // after login retained full API access until session expiry (5 days).
    // Fail closed here and revoke the session row.
    if (user.status === "disabled" || user.status === "inactive") {
      await db.collection("sessions").deleteOne({ token: sessionToken }).catch(() => {});
      return null;
    }

    const role = normalizeRole(user.role);
    const tenantId = user.tenantId
      ? String(user.tenantId)
      : session.tenantId
        ? String(session.tenantId)
        : DEFAULT_TENANT_ID;
    return {
      userId: user._id.toString(),
      role,
      tenantId,
      token: sessionToken,
      mustChangePassword: (user as any).mustChangePassword === true,
    };
  } catch (e) {
    logger.error("[api-auth] verifySession failed", e);
    return null;
  }
});

// ΓöÇΓöÇ Route Wrappers ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ

/**
 * Require authentication for an API route.
 * Returns 401 if not authenticated.
 */
export async function requireAuth(
  opts?: { allowDuringPasswordFence?: boolean }
): Promise<ApiAuthResult | NextResponse> {
  const session = await verifySession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // F2 fix: the forced-password-change fence previously lived only in the
  // page middleware (proxy.ts), which does not run for /api/* — an account
  // with mustChangePassword=true could call every authenticated API route
  // without ever rotating its temporary credential. Fail closed here;
  // routes that MUST stay reachable during the fence (change-password,
  // force-change-password) pass { allowDuringPasswordFence: true }.
  if (session.mustChangePassword && !opts?.allowDuringPasswordFence) {
    return NextResponse.json(
      { error: "Password change required", code: "PASSWORD_CHANGE_REQUIRED" },
      { status: 403 }
    );
  }
  return session;
}

/**
 * Require authentication AND a specific permission.
 */
export async function requirePermission(
  permission: PermissionKey | string
): Promise<ApiAuthResult | NextResponse> {
  const session = await verifySession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!hasPermission(session.role, permission)) {
    return NextResponse.json(
      { error: "Forbidden: insufficient permissions" },
      { status: 403 }
    );
  }

  return session;
}

/**
 * Require authentication AND admin-level role.
 */
export async function requireAdmin(): Promise<ApiAuthResult | NextResponse> {
  const auth = await requireAuth();
  if (isErrorResponse(auth)) return auth;
  // F1: previously blocked only role === "employee" — recruiters, auditors,
  // finance_admins and team_leads all passed an endpoint named requireAdmin.
  // Gate on the role hierarchy instead (hr_admin and above).
  if (!hasRoleLevel(auth.role, "hr_admin")) {
    return NextResponse.json(
      { error: "Forbidden: admin-level role required" },
      { status: 403 }
    );
  }
  return auth;
}

/**
 * Require authentication AND an HR-level role (super_admin, hr_admin, admin).
 * Managers are deliberately excluded: they are view-and-comment only for
 * tasks/projects, and reporting-manager assignments are CEO-controlled.
 */
const HR_LEVEL_ROLES = new Set(["super_admin", "hr_admin", "admin"]);

export async function requireHrLevel(): Promise<ApiAuthResult | NextResponse> {
  const auth = await requireAuth();
  if (isErrorResponse(auth)) return auth;
  if (!HR_LEVEL_ROLES.has(auth.role)) {
    return NextResponse.json(
      { error: "Forbidden: HR-level access required" },
      { status: 403 }
    );
  }
  return auth;
}

/**
 * Require authentication AND super_admin role.
 */
export async function requireSuperAdmin(): Promise<ApiAuthResult | NextResponse> {
  const auth = await requireAuth();
  if (isErrorResponse(auth)) return auth;
  if (auth.role !== "super_admin") {
    return NextResponse.json(
      { error: "Forbidden: only Super Admin can perform this action" },
      { status: 403 }
    );
  }
  return auth;
}

/**
 * Check if a result from requireAuth is an error response.
 */
export function isErrorResponse(
  result: ApiAuthResult | NextResponse
): result is NextResponse {
  return result instanceof NextResponse;
}
