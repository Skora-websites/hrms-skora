import { NextRequest } from "next/server";

// ══════════════════════════════════════════════════════════════════
// F7 + F8 — DB-backed session fence for the Edge middleware
// ══════════════════════════════════════════════════════════════════
// The fence runs for EVERY protected-prefix visit (cached 60s per token):
//   • "dead"    → session revoked in the DB or user disabled → bounce to login
//   • "ok"      → session valid; role is fresh from the DB (demotion-safe)
//   • "unknown" → DB/fence unreachable → edge fails OPEN (availability),
//                 safe because verifySession fail-CLOSES on every API route.
//
// The fence endpoint (/api/auth/fence) performs the full HMAC verify + DB
// session lookup + user-status check (lib/auth.ts, lib/api-auth.ts) — cookie
// presence alone NEVER authenticates.

const FENCE_CACHE_TTL_MS = 60_000;
const fenceCache = new Map<string, { result: FenceResult; at: number }>();

export type FenceResult =
  | { status: "ok"; role: string }
  | { status: "dead" }
  | { status: "unknown" };

function fenceCacheEvict(): void {
  if (fenceCache.size > 5000) fenceCache.clear();
}

export async function fenceSession(
  request: NextRequest,
  sessionCookie: string
): Promise<FenceResult> {
  const now = Date.now();
  fenceCacheEvict();

  const cached = fenceCache.get(sessionCookie);
  if (cached && now - cached.at < FENCE_CACHE_TTL_MS) return cached.result;

  let result: FenceResult = { status: "unknown" };
  try {
    const res = await fetch(new URL("/api/auth/fence", request.nextUrl.origin), {
      headers: { cookie: `session=${sessionCookie}` },
    });
    if (res.status === 401) {
      result = { status: "dead" };
    } else if (res.ok) {
      const data = await res.json().catch(() => null);
      const role =
        typeof data?.user?.role === "string" && data.user.role ? data.user.role : null;
      result = role ? { status: "ok", role } : { status: "unknown" };
    }
    // other non-ok statuses (503 etc.) → unknown → fail-open at the edge
  } catch {
    result = { status: "unknown" };
  }

  // Never cache "unknown" — retry the fence on the next request so a
  // transient DB blip doesn't pin cookie-fallback behaviour for 60s.
  if (result.status !== "unknown") {
    fenceCache.set(sessionCookie, { result, at: now });
  }
  return result;
}
