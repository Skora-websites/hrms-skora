import { NextRequest, NextResponse } from "next/server";
import { rolesEqual } from "@/lib/rbac";
import { getDb } from "@/lib/db/mongo-helper";
import {
  getPayGroups,
  createPayGroup,
  updatePayGroup,
  deletePayGroup,
  getPayrollRuns,
  getPayrollRunById,
  updatePayrollRun,
  deletePayrollRun,
  processPayroll,
  getPayrollDashboard,
  getPayrollTransactions,
  getEmployeePayrollTransactions,
  getSalaryComponents,
  createSalaryComponent,
  updateSalaryComponent,
  deleteSalaryComponent,
  markPayrollTransactionPaid,
} from "@/services/hrm/payroll";
import { requireAuth, requireAdmin, requireHrLevel, isErrorResponse } from "@/lib/api-auth";
import { ObjectId } from "@/lib/db/mysql";
import ExcelJS from "exceljs";

/** Managers may only read their direct reports' payroll data. Same
 *  resolution rule as leaves/employees/documents: reportingManager stores
 *  the manager's ObjectId or display name (CEO-assigned via dropdown). */
async function isDirectReport(managerId: string, employeeId: string): Promise<boolean> {
  try {
    const db = await getDb();
    if (!db) return false;
    const employee = await db.collection("users").findOne({ _id: new ObjectId(employeeId) });
    const rm = (employee as any)?.reportingManager;
    if (!rm) return false;
    if (rm === managerId) return true;
    const manager = await db.collection("users").findOne({ _id: new ObjectId(managerId) });
    return !!manager && rm === (manager as any).displayName;
  } catch {
    return false;
  }
}

/** Keep only the most recent three calendar months of payroll rows for
 *  non-CEO callers. Rows sort by createdAt; a row older than the first day
 *  of (currentMonth - 2) is outside the window. CEO (super_admin) is exempt. */
function withinLastThreeMonths(rows: any[]): any[] {
  const now = new Date();
  const cutoff = new Date(now.getFullYear(), now.getMonth() - 2, 1);
  return rows.filter((t) => {
    const d = t?.createdAt ? new Date(t.createdAt) : null;
    return d ? d >= cutoff : true; // rows without a timestamp stay visible
  });
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth();
    if (isErrorResponse(auth)) return auth;

    const tenantId = auth.tenantId;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    const type = searchParams.get("type");
    const userId = searchParams.get("userId");
    const payGroupId = searchParams.get("payGroupId");
    const dashboard = searchParams.get("dashboard");

    const HR_LEVEL_ROLES = new Set(["super_admin", "hr_admin", "admin"]);

    // Payroll is admin+ only (except employees viewing their own transactions)
    if (rolesEqual(auth.role, "employee")) {
      if (type === "transactions" && userId === auth.userId) {
        const transactions = await getEmployeePayrollTransactions(tenantId, userId);
        return NextResponse.json({ data: transactions });
      }
      return NextResponse.json({ error: "Forbidden: insufficient permissions" }, { status: 403 });
    }

    if (dashboard === "true") {
      if (!HR_LEVEL_ROLES.has(auth.role)) {
        return NextResponse.json({ error: "Forbidden: HR-level access required" }, { status: 403 });
      }
      const dashData = await getPayrollDashboard(tenantId);
      return NextResponse.json({ data: dashData });
    }

    if (type === "runs") {
      if (!HR_LEVEL_ROLES.has(auth.role)) {
        return NextResponse.json({ error: "Forbidden: HR-level access required" }, { status: 403 });
      }
      if (id) {
        const run = await getPayrollRunById(id);
        if (!run) {
          return NextResponse.json({ error: "Payroll run not found" }, { status: 404 });
        }
        return NextResponse.json({ data: run });
      }
      const runs = await getPayrollRuns(tenantId, payGroupId || undefined);
      return NextResponse.json({ data: runs });
    }

    if (type === "export-xlsx") {
      if (!id) {
        return NextResponse.json({ error: "Payroll run id required" }, { status: 400 });
      }
      if (!HR_LEVEL_ROLES.has(auth.role)) {
        return NextResponse.json({ error: "Forbidden: HR-level access required" }, { status: 403 });
      }
      const run = await getPayrollRunById(id);
      if (!run) {
        return NextResponse.json({ error: "Payroll run not found" }, { status: 404 });
      }
      // The service's PayrollTransaction type omits the denormalized
      // display fields the rows actually carry — read them loosely here.
      const transactions = (await getPayrollTransactions(id)) as any[];

      const wb = new ExcelJS.Workbook();
      wb.creator = "SKORA HRMS";
      const ws = wb.addWorksheet("Payroll Run", {
        views: [{ state: "frozen", ySplit: 1 }],
      });
      ws.columns = [
        { header: "Employee Name", key: "userName", width: 24 },
        { header: "Email", key: "userEmail", width: 30 },
        { header: "Employee Code", key: "employeeCode", width: 16 },
        { header: "Department", key: "department", width: 18 },
        { header: "Designation", key: "designation", width: 20 },
        { header: "Period Start", key: "periodStart", width: 14 },
        { header: "Period End", key: "periodEnd", width: 14 },
        { header: "Gross Pay (INR)", key: "grossPay", width: 16, style: { numFmt: '"₹"#,##0.00' } },
        { header: "Deductions (INR)", key: "totalDeductions", width: 16, style: { numFmt: '"₹"#,##0.00' } },
        { header: "Net Pay (INR)", key: "netPay", width: 16, style: { numFmt: '"₹"#,##0.00' } },
        { header: "Status", key: "status", width: 12 },
      ];
      for (const t of transactions) {
        ws.addRow({
          userName: t.userName || "Employee",
          userEmail: t.userEmail || "",
          employeeCode: t.employeeCode || "",
          department: t.department || "General",
          designation: t.designation || "Staff",
          periodStart: t.periodStart || run.periodStart || "",
          periodEnd: t.periodEnd || run.periodEnd || "",
          grossPay: Number(t.grossPay || 0),
          totalDeductions: Number(t.totalDeductions || 0),
          netPay: Number(t.netPay || 0),
          status: t.status || "Paid",
        });
      }
      // Style the header after all rows are added (ExcelJS applies header
      // row styling only via this manual pass).
      const header = ws.getRow(1);
      header.font = { bold: true, color: { argb: "FFFFFFFF" } };
      header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4F46E5" } };
      header.alignment = { vertical: "middle" };
      header.height = 22;
      // Totals row so the run's bottom line is visible at a glance.
      if (transactions.length > 0) {
        const totalRow = ws.addRow({
          userName: "TOTAL",
          grossPay: transactions.reduce((s: number, t: any) => s + Number(t.grossPay || 0), 0),
          totalDeductions: transactions.reduce((s: number, t: any) => s + Number(t.totalDeductions || 0), 0),
          netPay: transactions.reduce((s: number, t: any) => s + Number(t.netPay || 0), 0),
        });
        totalRow.font = { bold: true };
      }

      const period = run.periodStart ? String(run.periodStart).slice(0, 7) : "period";
      const buffer = await wb.xlsx.writeBuffer();
      return new NextResponse(buffer as ArrayBuffer, {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="payroll-run-${period}.xlsx"`,
        },
      });
    }

    if (type === "transactions") {
      // Non-CEO viewers see only the last three months of payroll history.
      const threeMonthWindow = !rolesEqual(auth.role, "super_admin");
      if (userId) {
        // Manager scoping: a manager may only read direct reports' salary
        // data; org-wide payroll reads are an HR-level capability.
        if (rolesEqual(auth.role, "manager") && userId !== auth.userId && !(await isDirectReport(auth.userId, userId))) {
          return NextResponse.json({ error: "Forbidden: you can only view your direct reports' payroll" }, { status: 403 });
        }
        let transactions = await getEmployeePayrollTransactions(tenantId, userId);
        if (threeMonthWindow) transactions = withinLastThreeMonths(transactions);
        return NextResponse.json({ data: transactions });
      }
      if (id) {
        if (!HR_LEVEL_ROLES.has(auth.role)) {
          return NextResponse.json({ error: "Forbidden: HR-level access required" }, { status: 403 });
        }
        let transactions = await getPayrollTransactions(id);
        if (threeMonthWindow) transactions = withinLastThreeMonths(transactions);
        return NextResponse.json({ data: transactions });
      }
      if (!HR_LEVEL_ROLES.has(auth.role)) {
        return NextResponse.json({ error: "Forbidden: HR-level access required" }, { status: 403 });
      }
    }

    if (type === "components") {
      if (!HR_LEVEL_ROLES.has(auth.role)) {
        return NextResponse.json({ error: "Forbidden: HR-level access required" }, { status: 403 });
      }
      const components = await getSalaryComponents(tenantId);
      return NextResponse.json({ data: components });
    }

    if (type === "pay-groups") {
      if (!HR_LEVEL_ROLES.has(auth.role)) {
        return NextResponse.json({ error: "Forbidden: HR-level access required" }, { status: 403 });
      }
      const groups = await getPayGroups(tenantId);
      return NextResponse.json({ data: groups });
    }

    if (!HR_LEVEL_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: HR-level access required" }, { status: 403 });
    }
    const payGroups = await getPayGroups(tenantId);
    return NextResponse.json({ data: payGroups });
  } catch (error: any) {
    console.error("GET /api/hrm/v2/payroll error:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireHrLevel();
    if (isErrorResponse(auth)) return auth;

    const tenantId = auth.tenantId;

    const body = await request.json();
    const action = body.action;
    const type = body.type;

    let result;

    if (action === "process") {
      if (!body.payGroupId || !body.periodStart || !body.periodEnd) {
        return NextResponse.json({ error: "payGroupId, periodStart, and periodEnd are required" }, { status: 400 });
      }
      result = await processPayroll(
        tenantId,
        body.payGroupId,
        new Date(body.periodStart),
        new Date(body.periodEnd),
        // The processor is ALWAYS the authenticated caller — a client-supplied
        // processedBy would let anyone launder attribution (and break the
        // self-approval ban on the finance approval step).
        auth.userId
      );
      return NextResponse.json({ data: result }, { status: 201 });
    }

    if (action === "approve_run") {
      // Dual control (G13): only finance-level roles approve; the processor
      // (any role) is banned from approving their own run inside the service.
      const approverRoles = new Set(["finance_admin", "super_admin"]);
      if (!approverRoles.has(auth.role)) {
        return NextResponse.json(
          { error: "Forbidden: payroll runs are approved by Finance or the CEO" },
          { status: 403 }
        );
      }
      if (!body.runId) {
        return NextResponse.json({ error: "runId is required" }, { status: 400 });
      }
      const { approvePayrollRun } = await import("@/services/hrm/payroll");
      const outcome = await approvePayrollRun(String(body.runId), auth.userId);
      if (!outcome.ok) {
        const status = outcome.code === "CONFLICT" ? 409 : outcome.code === "SELF_APPROVAL" ? 403 : outcome.code === "NOT_FOUND" ? 404 : 400;
        return NextResponse.json({ error: outcome.error }, { status });
      }
      return NextResponse.json({ data: outcome.run }, { status: 200 });
    }

    if (type === "pay-group" || action === "create_pay_group") {
      result = await createPayGroup(tenantId, body);
    } else if (type === "component" || action === "create_component") {
      result = await createSalaryComponent(tenantId, body);
    } else {
      return NextResponse.json({ error: "Invalid type. Use: pay-group, component" }, { status: 400 });
    }

    return NextResponse.json({ data: result }, { status: 201 });
  } catch (error: any) {
    if (error instanceof SyntaxError || error?.message?.includes("JSON")) {
      return NextResponse.json({ error: "Invalid or empty JSON payload" }, { status: 400 });
    }
    console.error("POST /api/hrm/v2/payroll error:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await requireHrLevel();
    if (isErrorResponse(auth)) return auth;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "id parameter required" }, { status: 400 });
    }

    const body = await request.json();
    const type = body.type;

    let result;
    if (body.action === "mark_paid") {
      // Dual control (G13): refuse disbursement while the run is still
      // awaiting finance approval. Legacy runs (created before the
      // approvalStatus field existed) carry no approvalStatus and stay payable.
      const { getPayrollTransactionById, getPayrollRunById } = await import("@/services/hrm/payroll");
      const txBefore = await getPayrollTransactionById(id);
      if (txBefore?.payrollRunId) {
        const runForTx = await getPayrollRunById(txBefore.payrollRunId);
        if (runForTx && (runForTx as any).approvalStatus === "pending") {
          return NextResponse.json(
            { error: "This payroll run is awaiting finance approval — disbursement is locked" },
            { status: 409 }
          );
        }
      }

      // Mark a payroll transaction paid and email the payslip PDF to the
      // employee using the shared SMTP transport (best-effort).
      const tx = await markPayrollTransactionPaid(id);
      if (!tx) return NextResponse.json({ error: "Record not found" }, { status: 404 });

      try {
        const db = await getDb();
        const t = tx as any;
        if (db && t.userEmail) {
          const settingsDoc = await db.collection("settings").findOne({ key: "offer_letter_config" });
          const cfg = settingsDoc?.settings || {};
          if (cfg.autoEmailOnRelease !== false) {
            const { generatePayslipPdf } = await import("@/lib/payslip-pdf");
            const { sendPayslipEmail } = await import("@/lib/email");
            const start = new Date(t.periodStart);
            const end = new Date(t.periodEnd);
            const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
            const periodLabel = start.getMonth() === end.getMonth()
              ? `${MONTHS[start.getMonth()]} ${start.getFullYear()}`
              : `${MONTHS[start.getMonth()]} – ${MONTHS[end.getMonth()]} ${end.getFullYear()}`;
            const pdf = await generatePayslipPdf(
              {
                userName: t.userName || "Employee",
                userEmail: t.userEmail,
                employeeCode: t.employeeCode,
                department: t.department,
                designation: t.designation,
                periodStart: t.periodStart,
                periodEnd: t.periodEnd,
                grossPay: t.grossPay || 0,
                netPay: t.netPay || 0,
                earnings: t.earnings,
                deductions: t.deductions,
                status: "paid",
              },
              cfg
            );
            const sent = await sendPayslipEmail({
              to: t.userEmail,
              employeeName: t.userName || "Employee",
              periodLabel,
              netPay: t.netPay || 0,
              companyName: cfg.companyName || "SKORA",
              pdfAttachment: { filename: pdf.filename, content: pdf.buffer },
            });
            const { ObjectId } = await import("@/lib/db/mysql");
            await db.collection("payroll_transactions").updateOne(
              { _id: ObjectId.isValid(id) ? new ObjectId(id) : (id as any) },
              { $set: { emailSent: sent === true, emailSentAt: sent ? new Date() : null } }
            );
          }
        }
      } catch (emailErr) {
        console.warn("Payslip email failed (payment itself succeeded):", emailErr);
      }

      return NextResponse.json({ data: tx });
    }
    if (type === "run") {
      result = await updatePayrollRun(id, body);
    } else if (type === "component") {
      result = await updateSalaryComponent(id, body);
    } else if (type === "pay-group") {
      result = await updatePayGroup(id, body);
    } else {
      return NextResponse.json({ error: "Invalid type" }, { status: 400 });
    }

    if (!result) {
      return NextResponse.json({ error: "Record not found" }, { status: 404 });
    }

    return NextResponse.json({ data: result });
  } catch (error: any) {
    if (error instanceof SyntaxError || error?.message?.includes("JSON")) {
      return NextResponse.json({ error: "Invalid or empty JSON payload" }, { status: 400 });
    }
    console.error("PATCH /api/hrm/v2/payroll error:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await requireHrLevel();
    if (isErrorResponse(auth)) return auth;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    const type = searchParams.get("type");

    if (!id) {
      return NextResponse.json({ error: "id parameter required" }, { status: 400 });
    }

    let success = false;
    if (type === "run") {
      success = await deletePayrollRun(id);
    } else if (type === "component") {
      success = await deleteSalaryComponent(id);
    } else if (type === "pay-group") {
      success = await deletePayGroup(id);
    } else {
      return NextResponse.json({ error: "Invalid type" }, { status: 400 });
    }

    if (!success) {
      return NextResponse.json({ error: "Record not found or deletion failed" }, { status: 404 });
    }

    return NextResponse.json({ success: true, message: "Record deleted successfully" });
  } catch (error: any) {
    console.error("DELETE /api/hrm/v2/payroll error:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}
