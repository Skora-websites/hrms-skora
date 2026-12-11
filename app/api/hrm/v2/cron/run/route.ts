import { NextRequest, NextResponse } from "next/server";
import { executeShiftAutoPunchout } from "@/services/hrm/automations/autopunchout";
import { executeMonthlyLeaveAccrual } from "@/services/hrm/automations/leave-accrual";
import { executeLateMarkDeductions } from "@/services/hrm/automations/late-mark-deduction";
import { executeAuditLogRetention } from "@/services/hrm/automations/retention";
import { requireHrLevel, isErrorResponse } from "@/lib/api-auth";
import { getDb } from "@/lib/db/mysql";
import crypto from "crypto";

// Fail-closed: no hardcoded fallback. If CRON_SECRET is not configured on the
// deployment, secret-based cron authentication is disabled entirely and only
// an active HR-level web session can trigger jobs. Never commit a default
// secret — set CRON_SECRET in the environment (aaPanel env / .env.local).
// F3: no `|| ""` fallback — an unset secret previously made `"" === ""`
// true, so an empty Bearer token authenticated. Bearer auth now requires a
// >=32-char secret. F12: comparison is constant-time.
const CRON_SECRET = process.env.CRON_SECRET || ""; // fail closed: "" never passes the length gate

function cronSecretConfigured(): boolean {
  return typeof CRON_SECRET === "string" && CRON_SECRET.length >= 32;
}

async function isAuthorized(request: NextRequest): Promise<boolean> {
  // Narrow the module-level secret locally so TypeScript knows it is a
  // string inside this block (a function-call guard cannot narrow).
  const cronSecret = CRON_SECRET;
  if (typeof cronSecret === "string" && cronSecret.length >= 32) {
    // 1. Check Bearer CRON_SECRET header (for aaPanel curl / webhooks)
    const authHeader = request.headers.get("authorization");
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const provided = authHeader.slice("Bearer ".length).trim();
      // F12: constant-time comparison replaces `===`.
      const a = Buffer.from(provided);
      const b = Buffer.from(cronSecret);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return true;
      }
    }

    // F10: the `?secret=` query fallback is removed — secrets in URLs leak
    // via access logs, browser history and Referer headers.
  }

  // 3. Check active HR Admin / Super Admin web session
  const auth = await requireHrLevel();
  if (!isErrorResponse(auth)) {
    return true;
  }

  return false;
}

export async function GET(request: NextRequest) {
  const authorized = await isAuthorized(request);
  if (!authorized) {
    return NextResponse.json(
      { error: "Unauthorized: Invalid CRON_SECRET or session" },
      { status: 401 }
    );
  }

  const { searchParams } = new URL(request.url);
  const statusParam = searchParams.get("status");

  // Fetch recent execution history
  if (statusParam === "history") {
    const db = await getDb();
    if (!db) {
      return NextResponse.json({ error: "Database unavailable" }, { status: 503 });
    }

    const history = await db
      .collection("cron_job_logs")
      .find({})
      .sort({ executedAt: -1 })
      .limit(25)
      .toArray();

    return NextResponse.json({ success: true, history });
  }

  // Quick execution via GET (for simple aaPanel URL tasks)
  return handleJobExecution(request);
}

export async function POST(request: NextRequest) {
  const authorized = await isAuthorized(request);
  if (!authorized) {
    return NextResponse.json(
      { error: "Unauthorized: Invalid CRON_SECRET or session" },
      { status: 401 }
    );
  }

  return handleJobExecution(request);
}

async function handleJobExecution(request: NextRequest) {
  const startTime = Date.now();
  const searchParams = request.nextUrl.searchParams;
  let job = searchParams.get("job");
  const force = searchParams.get("force") === "true";
  const dryRun = searchParams.get("dryRun") === "true";

  // Also check JSON body if available
  if (request.method === "POST") {
    try {
      const body = await request.clone().json().catch(() => null);
      if (body?.job) job = body.job;
    } catch {
      // Ignore JSON parse errors
    }
  }

  const tenantId = "default";
  const results: Record<string, any> = {};

  // ── Job lock (Phase 6) ────────────────────────────────────────
  // Overlapping cron triggers (aaPanel retries, manual + scheduled at once)
  // would double-run automations: two auto-punchouts, two accrual passes.
  // A "running" cron_job_logs row younger than the lock window blocks a
  // second execution; stale rows (crashed runs) expire silently.
  const lockName = job || "all";
  const LOCK_WINDOW_MS = 15 * 60 * 1000;
  const db = await getDb();
  if (!db) return NextResponse.json({ error: "Database not available" }, { status: 503 });
  const recentRunning = await db.collection("cron_job_logs").findOne({
    jobName: lockName,
    status: "running",
    executedAt: { $gt: new Date(Date.now() - LOCK_WINDOW_MS) },
  });
  if (recentRunning && !force) {
    return NextResponse.json(
      {
        success: false,
        error: `Job "${lockName}" is already running (started ${recentRunning.executedAt}). Pass force=true to override.`,
        code: "JOB_ALREADY_RUNNING",
      },
      { status: 409 }
    );
  }
  const lockInsert = await db.collection("cron_job_logs").insertOne({
    tenantId,
    jobName: lockName,
    status: "running",
    executedAt: new Date(),
    payload: { force, dryRun, startedAt: new Date().toISOString() },
  } as any);
  const lockId = lockInsert.insertedId;

  try {
    if (job === "auto-punchout" || job === "all" || !job) {
      results.autoPunchout = await executeShiftAutoPunchout(tenantId, { forceAll: force });
    }

    if (job === "leave-accrual" || job === "all") {
      results.leaveAccrual = await executeMonthlyLeaveAccrual(tenantId, { force });
    }

    if (job === "late-deductions" || job === "all") {
      results.lateMarkDeductions = await executeLateMarkDeductions(tenantId, { dryRun });
    }

    if (job === "audit-retention" || job === "all") {
      results.auditRetention = await executeAuditLogRetention(tenantId, { dryRun });
    }

    if (job === "session-cleanup" || job === "all") {
      // F6 (CWE-613): DB-side TTL enforcement. MySQL has no native TTL, so
      // the cron purges expired sessions — matching the $gt: new Date()
      // read filters in lib/auth.ts / lib/api-auth.ts.
      const purgeRes = await db.collection("sessions").deleteMany({
        expiresAt: { $lt: new Date() },
      });
      results.sessionCleanup = { deletedCount: purgeRes.deletedCount };
    }

    const durationMs = Date.now() - startTime;

    // Release the lock as success (best-effort).
    try {
      await db.collection("cron_job_logs").updateOne(
        { _id: lockId },
        { $set: { status: "success", payload: { durationMs, finishedAt: new Date().toISOString() } } }
      );
    } catch { /* best-effort */ }

    return NextResponse.json({
      success: true,
      message: `Cron automation ${job || "all"} executed successfully`,
      durationMs,
      timestamp: new Date().toISOString(),
      results,
    });
  } catch (error: any) {
    // Release the lock as failed (best-effort) so the next trigger can run.
    try {
      await db.collection("cron_job_logs").updateOne(
        { _id: lockId },
        { $set: { status: "failed", payload: { error: String(error?.message || error), finishedAt: new Date().toISOString() } } }
      );
    } catch { /* best-effort */ }
    return NextResponse.json(
      {
        success: false,
        error: error.message || "Failed to execute cron automation",
        durationMs: Date.now() - startTime,
      },
      { status: 500 }
    );
  }
}
