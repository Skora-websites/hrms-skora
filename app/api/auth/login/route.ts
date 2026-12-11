import { NextRequest, NextResponse } from "next/server";
import { createSession, signInWithMongo, signCookieValue, SESSION_COOKIE_OPTIONS, SESSION_EXPIRES_IN_MS } from "@/lib/auth";
import { withErrorHandler, badRequest, ApiError } from "@/lib/api-handler";
import { getSessionTimeoutMs } from "@/lib/session-policy";
import { checkRateLimit, recordFailure, clearFailures, clientIp, type RateLimitOptions } from "@/lib/rate-limit";

// ── Brute-force protection (in-memory; resets on deploy) ─────────────
// 5 failed attempts per email+IP within 15 minutes → 15-minute lockout.
const LOGIN_LIMITS: RateLimitOptions = {
  max: 5,
  windowMs: 15 * 60 * 1000,
  lockoutMs: 15 * 60 * 1000,
};

function attemptKey(email: string, ip: string): string {
  return `login:${email.toLowerCase().trim()}|${ip}`;
}

export const POST = withErrorHandler(async (request: NextRequest) => {
  const body = await request.json();
  const { email, password } = body;

  if (!email || !password) {
    return badRequest("Email and password are required");
  }

  // Brute-force guard (best-effort IP extraction behind proxies).
  const ip = clientIp(request.headers);
  const rateKey = attemptKey(String(email), ip);
  const limit = await checkRateLimit(rateKey, LOGIN_LIMITS);
  if (limit.locked) {
    return NextResponse.json(
      {
        error: `Too many failed login attempts. Please try again in ${Math.ceil(limit.retryAfterSec / 60)} minute(s).`,
      },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
    );
  }

  // Authenticate against database — catch auth errors and return 401
  let user;
  try {
    user = await signInWithMongo(email, password);
  } catch (authError: any) {
    if (authError instanceof ApiError) throw authError; // 503 via withErrorHandler
    const msg = authError?.message || "Invalid credentials";
    await recordFailure(rateKey, LOGIN_LIMITS);
    return NextResponse.json(
      { error: msg },
      { status: 401 }
    );
  }

  await clearFailures(rateKey);

  // Create session in database
  const sessionToken = await createSession(user.id);

  // F6: the hardcoded HRMS_ACCOUNT_ROLES email→role override is removed.
  // The DB is the single source of truth for roles (verifySession re-reads
  // the role on every request); no static map may elevate accounts at login.
  const effectiveRole = user.role;

  const response = NextResponse.json({ success: true });
  // Session lifetime honors the CEO's Session Timeout setting when configured
  // (minutes → ms; falls back to the 5-day default). Cookies are HMAC-signed
  // (see lib/auth.ts) so middleware can trust the role/status values.
  const sessionMaxAgeSec = Math.max(300, Math.floor((await getSessionTimeoutMs()) / 1000));
  response.cookies.set("session", await signCookieValue(sessionToken), {
    ...SESSION_COOKIE_OPTIONS,
    maxAge: sessionMaxAgeSec,
  });

  response.cookies.set("user_role", await signCookieValue(effectiveRole), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: sessionMaxAgeSec,
  });

  // Mirror the account status into a short-lived cookie so the middleware can
  // fence still-pending registrations without a DB round-trip per request.
  const accountStatus = (user as any).status || "active";
  response.cookies.set("user_status", await signCookieValue(accountStatus), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 3600,
  });

  // Check if user must change password on first login
  const mustChange = (user as any).mustChangePassword === true;
  if (mustChange) {
    response.cookies.set("must_change_password", "1", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: sessionMaxAgeSec,
    });
  }

  return response;
}, { label: "Login" });
