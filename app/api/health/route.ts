import { NextResponse } from "next/server";
import { getMySQLPool } from "@/lib/db/mysql";

export const dynamic = "force-dynamic";

export async function GET() {
  // Probe the actual pool instead of guessing env-var names: Vercel may name
  // the DB config differently (DATABASE_URL vs MYSQL_*), and the old name
  // heuristic reported "not_configured" (503) even when the DB was reachable
  // — making this probe useless as an uptime signal.
  let dbStatus: "ok" | "error" | "not_configured" = "ok";
  let dbLatencyMs: number | null = null;

  try {
    const pool = getMySQLPool();
    const t0 = Date.now();
    await pool.query("SELECT 1");
    dbLatencyMs = Date.now() - t0;
  } catch (err: any) {
    const msg = String(err?.message || err);
    dbStatus = /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|access denied/i.test(msg) ? "error" : "not_configured";
  }

  const healthy = dbStatus === "ok";
  return NextResponse.json(
    {
      status: healthy ? "ok" : "degraded",
      service: "hrms-api",
      version: "2.0.0",
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      checks: {
        database: {
          status: dbStatus,
          latencyMs: dbLatencyMs,
        },
      },
    },
    { status: healthy ? 200 : 503 }
  );
}
