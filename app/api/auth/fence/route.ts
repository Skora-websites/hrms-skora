import { NextRequest, NextResponse } from "next/server";
import { requireAuth, isErrorResponse } from "@/lib/api-auth";

// ══════════════════════════════════════════════════════════════════
// DB-backed session fence for the Edge middleware (F5 + F7).
// ══════════════════════════════════════════════════════════════════
// GET /api/auth/fence
//   200 → session valid (HMAC verified + DB session row + user status OK)
//   401 → session invalid or user disabled → middleware bounces to login
//
// requireAuth → verifySession does the full HMAC verify, DB session lookup
// and user-status check — cookie presence alone NEVER authenticates here.

export async function GET(request: NextRequest) {
  const auth = await requireAuth();
  if (isErrorResponse(auth)) return auth;

  return NextResponse.json({
    user: { id: auth.userId, role: auth.role },
  });
}
