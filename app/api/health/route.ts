import { NextResponse } from "next/server";
import { getMySQLPool } from "@/lib/db/mysql";

export const dynamic = "force-dynamic";

export async function GET() {
  let dbStatus: "ok" | "error" | "not_configured" = "ok";
  let dbLatencyMs: number | null = null;

  const dbConfigured = Boolean(
    process.env.MYSQL_HOST || process.env.DATABASE_URL || process.env.MYSQL_DATABASE
  );

  if (!dbConfigured) {
    dbStatus = "not_configured";
  } else {
    try {
      const pool = await getMySQLPool();
      const t0 = Date.now();
      await pool.query("SELECT 1");
      dbLatencyMs = Date.now() - t0;
    } catch {
      dbStatus = "error";
    }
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
