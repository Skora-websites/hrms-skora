import { NextResponse } from "next/server";

/**
 * GET /api/dashboard/stats — RETIRED (CRM removal, migration 0006).
 *
 * This endpoint used to aggregate the legacy CRM tables (leads/deals). The
 * CRM module is archived; the live HR dashboards consume the role-scoped
 * summaries instead:
 *
 *   /api/hrm/v2/superadmin/dashboard-summary
 *   /api/hrm/v2/hr-admin/dashboard-summary
 *   /api/hrm/v2/manager/dashboard-summary
 *   /api/hrm/v2/employee/dashboard-summary
 *
 * No in-repo caller exists (hooks/useDashboardStats had zero consumers).
 */
export async function GET() {
  return NextResponse.json(
    {
      error: "This endpoint was retired with the CRM module.",
      message: "Use the role-scoped dashboard-summary endpoints under /api/hrm/v2/* instead.",
    },
    { status: 410 }
  );
}
