import { NextRequest, NextResponse } from "next/server";
import {
  getEmployeeExits,
  getEmployeeExitById,
  initiateExit,
  updateExitStatus,
  updateExitClearance,
  addExitInterview,
  getExitSettings,
  updateExitSettings,
  getEmployeeNoticePeriod,
  initiateNoticePeriod,
  waiveNoticePeriod,
  extendNoticePeriod,
  getExitDashboard,
} from "@/services/hrm/exit";
import {
  calculateFnFSettlement,
  createExitSettlement,
  getExitSettlements,
  getExitSettlementById,
  updateExitSettlement,
  disburseExitSettlement,
} from "@/services/hrm/exit/settlement";
import { requireAuth, requireAdmin, isErrorResponse } from "@/lib/api-auth";
import { getDb } from "@/lib/db/mongo-helper";
import { ObjectId } from "@/lib/db/mysql";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth();
    if (isErrorResponse(auth)) return auth;

    const tenantId = auth.tenantId;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    const userId = searchParams.get("userId");
    const status = searchParams.get("status");
    const dashboard = searchParams.get("dashboard");
    const settings = searchParams.get("settings");
    const noticePeriod = searchParams.get("noticePeriod");
    const settlement = searchParams.get("settlement");

    if (settlement === "true") {
      if (id) {
        const item = await getExitSettlementById(id);
        if (!item) return NextResponse.json({ error: "Settlement record not found" }, { status: 404 });
        if (auth.role === "employee" && item.userId !== auth.userId) {
          return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
        return NextResponse.json({ data: item });
      }

      if (searchParams.get("calculate") === "true" && userId) {
        if (auth.role === "employee" && userId !== auth.userId) {
          return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
        const resignDate = searchParams.get("resignationDate") || new Date().toISOString().slice(0, 10);
        const lwd = searchParams.get("lastWorkingDate") || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
        const calculation = await calculateFnFSettlement(tenantId, userId, resignDate, lwd);
        return NextResponse.json({ data: calculation });
      }

      const list = await getExitSettlements(tenantId, (status as any) || undefined);
      if (auth.role === "employee") {
        return NextResponse.json({ data: list.filter((s) => s.userId === auth.userId) });
      }
      return NextResponse.json({ data: list });
    }

    if (dashboard === "true") {
      if (auth.role === "employee") {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const dashData = await getExitDashboard(tenantId);
      return NextResponse.json({ data: dashData });
    }

    if (settings === "true") {
      const exitSettings = await getExitSettings(tenantId);
      return NextResponse.json({ data: exitSettings });
    }

    if (noticePeriod === "true" && userId) {
      if (auth.role === "employee" && userId !== auth.userId) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const period = await getEmployeeNoticePeriod(userId);
      return NextResponse.json({ data: period });
    }

    if (id) {
      const exit = await getEmployeeExitById(id);
      if (!exit) {
        return NextResponse.json({ error: "Exit record not found" }, { status: 404 });
      }
      // IDOR guard: employees may only view their own exit record.
      if (auth.role === "employee" && exit.userId !== auth.userId) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      return NextResponse.json({ data: exit });
    }

    const exits = await getEmployeeExits(tenantId, (status as any) || undefined);
    // Employees may only see their own exit records — the full list is
    // sensitive HR data (reasons, exit types).
    if (auth.role === "employee") {
      return NextResponse.json({ data: exits.filter((e: any) => e.userId === auth.userId) });
    }
    return NextResponse.json({ data: exits });
  } catch (error: any) {
    console.error("GET /api/hrm/v2/exit error:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAdmin();
    if (isErrorResponse(auth)) return auth;

    const tenantId = auth.tenantId;

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid or empty JSON payload" }, { status: 400 });
    }
    const action = body.action;

    if (action === "initiate") {
      if (!body.userId) {
        return NextResponse.json({ error: "userId is required to initiate exit" }, { status: 400 });
      }
      const exit = await initiateExit(tenantId, {
        userId: body.userId,
        resignationDate: new Date(body.resignationDate),
        lastWorkingDate: new Date(body.lastWorkingDate),
        reason: body.reason,
        exitType: body.exitType,
      });
      return NextResponse.json({ data: exit }, { status: 201 });
    }

    if (action === "clearance") {
      const updated = await updateExitClearance(body.exitId, body.clearanceId, body.clearedBy, body.notes);
      if (!updated) {
        return NextResponse.json({ error: "Exit record not found" }, { status: 404 });
      }
      return NextResponse.json({ data: updated });
    }

    if (action === "interview") {
      const updated = await addExitInterview(body.exitId, body.interview);
      if (!updated) {
        return NextResponse.json({ error: "Exit record not found" }, { status: 404 });
      }
      return NextResponse.json({ data: updated });
    }

    if (action === "notice_period") {
      const period = await initiateNoticePeriod(tenantId, {
        userId: body.userId,
        startDate: new Date(body.startDate),
        endDate: new Date(body.endDate),
        remainingDays: body.remainingDays,
      });
      return NextResponse.json({ data: period }, { status: 201 });
    }

    if (action === "waive_notice") {
      const period = await waiveNoticePeriod(body.noticePeriodId, body.waivedById);
      if (!period) {
        return NextResponse.json({ error: "Notice period not found" }, { status: 404 });
      }
      return NextResponse.json({ data: period });
    }

    if (action === "extend_notice") {
      const period = await extendNoticePeriod(body.noticePeriodId, body.extendedDays, body.reason);
      if (!period) {
        return NextResponse.json({ error: "Notice period not found" }, { status: 404 });
      }
      return NextResponse.json({ data: period });
    }

    // ── F&F Settlement Actions ─────────────────────────
    if (action === "settlement_calculate") {
      if (!body.userId || !body.resignationDate || !body.lastWorkingDate) {
        return NextResponse.json({ error: "userId, resignationDate, and lastWorkingDate are required" }, { status: 400 });
      }
      const calculation = await calculateFnFSettlement(
        tenantId,
        body.userId,
        body.resignationDate,
        body.lastWorkingDate,
        body.overrides
      );
      return NextResponse.json({ data: calculation });
    }

    if (action === "settlement_create") {
      if (!body.userId) {
        return NextResponse.json({ error: "userId is required" }, { status: 400 });
      }
      const settlement = await createExitSettlement(tenantId, body);
      return NextResponse.json({ data: settlement }, { status: 201 });
    }

    if (action === "settlement_update") {
      if (!body.id) {
        return NextResponse.json({ error: "id is required" }, { status: 400 });
      }
      const updated = await updateExitSettlement(body.id, body.data || body);
      if (!updated) {
        return NextResponse.json({ error: "Settlement record not found" }, { status: 404 });
      }
      return NextResponse.json({ data: updated });
    }

    if (action === "settlement_approve") {
      // Dual control via the approval engine: step 1 HR band, step 2 finance.
      // The engine enforces step authorization and the self-approval ban.
      if (!body.id || !body.decision || !["approve", "reject"].includes(body.decision)) {
        return NextResponse.json({ error: "id and decision ('approve'|'reject') are required" }, { status: 400 });
      }
      const { approveExitSettlement } = await import("@/services/hrm/exit/settlement");
      const outcome = await approveExitSettlement(
        String(body.id),
        auth.userId,
        auth.role,
        body.decision,
        body.note ? String(body.note) : undefined
      );
      if (!outcome.ok) {
        const status = outcome.code === "CONFLICT" ? 409 : outcome.code === "SELF_APPROVAL" ? 403 : outcome.code === "NOT_FOUND" ? 404 : 400;
        return NextResponse.json({ error: outcome.error }, { status });
      }
      return NextResponse.json({ data: { id: body.id, approvalStatus: outcome.approvalStatus } });
    }

    if (action === "settlement_disburse") {
      if (!body.id) {
        return NextResponse.json({ error: "id is required" }, { status: 400 });
      }
      let settled;
      try {
        settled = await disburseExitSettlement(body.id, auth.userId);
      } catch (e: any) {
        if (e?.message?.includes("locked")) {
          return NextResponse.json({ error: e.message }, { status: 409 });
        }
        throw e;
      }
      if (!settled) {
        return NextResponse.json({ error: "Settlement record not found" }, { status: 404 });
      }
      return NextResponse.json({ data: settled });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (error: any) {
    if (error instanceof SyntaxError || error?.message?.includes("JSON")) {
      return NextResponse.json({ error: "Invalid or empty JSON payload" }, { status: 400 });
    }
    console.error("POST /api/hrm/v2/exit error:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await requireAdmin();
    if (isErrorResponse(auth)) return auth;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "id parameter required" }, { status: 400 });
    }

    const body = await request.json();
    const action = body.action;

    let updated;
    if (action === "status") {
      updated = await updateExitStatus(id, body.status);

      // When an exit is completed, email the experience letter PDF to the
      // departing employee (best-effort — payment/status change must not fail).
      if (updated && body.status === "completed") {
        try {
          const db = await getDb();
          if (db) {
            const exit: any = await getEmployeeExitById(id);
            const user: any = exit
              ? await db.collection("users").findOne({ _id: new ObjectId(exit.userId) })
              : null;
            if (user?.email) {
              const settingsDoc = await db.collection("settings").findOne({ key: "offer_letter_config" });
              const cfg = settingsDoc?.settings || {};
              if (cfg.autoEmailOnRelease !== false) {
                const { generateExperienceLetterPdf } = await import("@/lib/experience-letter-pdf");
                const { sendExperienceLetterEmail } = await import("@/lib/email");
                const pdf = await generateExperienceLetterPdf(
                  {
                    employeeName: user.displayName || user.firstName || user.email,
                    employeeCode: user.employeeCode,
                    designation: user.designationName || user.designation,
                    department: user.departmentName || user.department,
                    joiningDate: user.joiningDate || null,
                    lastWorkingDate: exit.lastWorkingDate || null,
                  },
                  cfg
                );
                const lwd = exit.lastWorkingDate
                  ? new Date(exit.lastWorkingDate).toLocaleDateString("en-IN", { year: "numeric", month: "long", day: "numeric" })
                  : "the last working date";
                const sent = await sendExperienceLetterEmail({
                  to: user.email,
                  employeeName: user.displayName || user.firstName || user.email,
                  lastWorkingDate: lwd,
                  companyName: cfg.companyName || "SKORA",
                  pdfAttachment: { filename: pdf.filename, content: pdf.buffer },
                });
                await db.collection("employee_exits").updateOne(
                  { _id: new ObjectId(id) },
                  { $set: { experienceLetterEmailSent: sent === true, experienceLetterEmailSentAt: sent ? new Date() : null } }
                );
              }
            }
          }
        } catch (emailErr) {
          console.warn("Experience letter email failed (exit status itself saved):", emailErr);
        }
      }
    } else if (action === "settings") {
      updated = await updateExitSettings(id, body);
    } else {
      return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }

    if (!updated) {
      return NextResponse.json({ error: "Record not found" }, { status: 404 });
    }

    return NextResponse.json({ data: updated });
  } catch (error: any) {
    if (error instanceof SyntaxError || error?.message?.includes("JSON")) {
      return NextResponse.json({ error: "Invalid or empty JSON payload" }, { status: 400 });
    }
    console.error("PATCH /api/hrm/v2/exit error:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}
