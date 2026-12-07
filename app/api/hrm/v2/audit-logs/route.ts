import { NextRequest, NextResponse } from "next/server";
import { requireAuth, isErrorResponse } from "@/lib/api-auth";
import { withErrorHandler } from "@/lib/api-handler";
import { getAuditLogs } from "@/services/hrm/audit";

export const GET = withErrorHandler(async (request: NextRequest) => {
  const auth = await requireAuth();
  if (isErrorResponse(auth)) return auth;
  // Audit logs expose security-relevant events — CEO and auditor only
  // (docs/permissions.md §2). HR admins are the SUBJECT of many audit rows
  // (role changes, PII reveals) and must not review their own trail; the
  // auditor role exists precisely for independent review. The CEO page is
  // the only UI consumer (nav-gated to super_admin).
  if (!["super_admin", "auditor"].includes(auth.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { searchParams } = new URL(request.url);
  const limit = Number(searchParams.get("limit")) || 50;
  const logs = await getAuditLogs(auth.tenantId, { limit });
  return NextResponse.json({ data: logs });
}, { label: "AuditLogs List" });
