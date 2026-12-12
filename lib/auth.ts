import "server-only";
import { cookies } from "next/headers";
import { getDb } from "./db/mongo-helper";
import { ApiError } from "./api-handler";
import { normalizeRoleStrict } from "./role-utils";
import { ObjectId } from "./db/mysql";
import crypto from "crypto";
import bcrypt from "bcryptjs";
// Signed-cookie helpers live in lib/edge-cookies.ts (pure Web Crypto, no
// Node built-ins) so the Edge middleware can import them without pulling
// MongoDB/dns into the Edge runtime. Re-exported below for API-route callers.
import { signCookieValue, verifyCookieValue } from "./edge-cookies";

async function getDbWithTimeout(): Promise<Awaited<ReturnType<typeof getDb>>> {
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 9000));
  const dbPromise = getDb();
  return Promise.race([dbPromise, timeout]);
}

export interface Session {
  user: {
    id: string;
    name?: string | null;
    email?: string | null;
    image?: string | null;
    role: string;
    department?: string | null;
    /** Canonical account status: e.g. pending_verification, active, disabled. */
    status?: string | null;
    /** Official HR-issued employee code, if one has been assigned. */
    employeeCode?: string | null;
    /** Coarse onboarding state: pending -> approved/rejected. */
    onboardingStatus?: string | null;
    /** CEO-assigned reporting manager (display name) — employee hub reads it. */
    reportingManager?: string | null;
    /** Self-service profile fields (employee profile page). */
    phone?: string | null;
    emergencyContact?: string | null;
    bankAccount?: string | null;
    mustChangePassword?: boolean;
  } | null;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function auth(): Promise<Session> {
  const cookieStore = await cookies();
  const rawCookie = cookieStore.get("session")?.value;
  if (!rawCookie) return { user: null };

  try {
    // The cookie holds "<token>.<hmac>" — verify the signature and use the
    // RAW token for the DB lookup. Comparing the signed blob directly would
    // never match and silently break every authenticated API call.
    const sessionToken = await verifyCookieValue(rawCookie);
    if (!sessionToken) return { user: null };

    const db = await getDbWithTimeout();
    if (!db) return { user: null };
    const session = await db.collection("sessions").findOne({
      token: sessionToken,
      expiresAt: { $gt: new Date() },
    });
    if (!session) return { user: null };

    const user = await db.collection("users").findOne({ _id: new ObjectId(session.userId) });
    if (!user) return { user: null };

    // F4: fail closed for hard-disabled accounts — status was previously
    // only checked at login, so disabled users kept access for the full
    // session lifetime. pending_verification users DO get a session; the
    // middleware and onboarding gates fence them.
    // F4 (extended): same fail-closed rule now covers loginStatus — the
    // "disable login" flag must gate live sessions too, not just the login
    // form (mirrors signInWithMongo's check exactly).
    if (
      user.status === "disabled" ||
      user.status === "inactive" ||
      user.loginStatus === "disabled"
    ) {
      return { user: null };
    }

    const role = normalizeRoleStrict(user.role);
    return {
      user: {
        id: user._id.toString(),
        name: user.displayName || user.firstName || null,
        email: user.email || null,
        image: user.image || null,
        role,
        department: user.department || user.departmentName || null,
        status: user.status || null,
        employeeCode: user.employeeCode || null,
        onboardingStatus: user.onboardingStatus || null,
        reportingManager: user.reportingManager || null,
        phone: user.phone || null,
        emergencyContact: user.emergencyContact || null,
        bankAccount: user.bankAccount || null,
        mustChangePassword: user.mustChangePassword || false,
      },
    };
  } catch {
    return { user: null };
  }
}

export const SESSION_EXPIRES_IN_MS = 60 * 60 * 24 * 5 * 1000;

// F10: maxAge now derives from the single session-lifetime constant so the
// cookie and the DB session expiry can never drift apart.
export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: Math.floor(SESSION_EXPIRES_IN_MS / 1000),
};

export async function createSession(userId: string): Promise<string> {
  const db = await getDb();
  if (!db) throw new ApiError("Login is temporarily unavailable. Please try again shortly.", 503);
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_EXPIRES_IN_MS);
  await db.collection("sessions").insertOne({ token, userId, expiresAt, createdAt: new Date() });
  return token;
}

export async function destroySession(): Promise<void> {
  const cookieStore = await cookies();
  const rawCookie = cookieStore.get("session")?.value;
  if (rawCookie) {
    try {
      // Strip the HMAC — the sessions collection stores the raw token.
      const sessionToken = await verifyCookieValue(rawCookie);
      if (sessionToken) {
        const db = await getDb();
        if (db) await db.collection("sessions").deleteOne({ token: sessionToken });
      }
    } catch { /* ignore */ }
  }
  cookieStore.delete("session");
}

export async function signInWithMongo(
  email: string,
  password: string
): Promise<{ id: string; email: string; role: string; displayName: string; mustChangePassword: boolean }> {
  const db = await getDbWithTimeout();
  if (!db) throw new ApiError("Login is temporarily unavailable. Please try again shortly.", 503);
  const user = await db.collection("users").findOne({ email: email.toLowerCase().trim() });
  if (!user) throw new Error("Invalid email or password");
  // F13: legacy plaintext `password` fallback removed — bcrypt.compare
  // against a non-bcrypt string always failed anyway; fail closed instead.
  // Legacy plaintext rows must be migrated via scripts before login works.
  const passwordHash = user.passwordHash;
  if (!passwordHash) throw new Error("Invalid email or password");
  const valid = await verifyPassword(password, passwordHash);
  if (!valid) throw new Error("Invalid email or password");
  if (user.status === "disabled" || user.status === "inactive" || user.loginStatus === "disabled") {
    throw new Error("This account has been disabled");
  }
  return {
    id: user._id.toString(),
    email: user.email,
    role: normalizeRoleStrict(user.role),
    displayName: user.displayName || user.firstName || email,
    mustChangePassword: user.mustChangePassword === true,
  };
}

export async function setAdminSessionCookie(token: string = "authenticated"): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set("admin_session", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });
}

export async function clearAdminSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete("admin_session");
}

export async function isSubmittedAdminAuthenticated(): Promise<boolean> {
  // F5: previously returned true for ANY admin_session cookie value —
  // presence alone is forgeable by setting <name>=anything. Verify the HMAC
  // signature; DB-backed authority still flows through requireAuth.
  const cookieStore = await cookies();
  const raw = cookieStore.get("admin_session")?.value;
  if (!raw) return false;
  return Boolean(await verifyCookieValue(raw));
}

export { signCookieValue, verifyCookieValue };
