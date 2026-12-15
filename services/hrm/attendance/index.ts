import "server-only";
import {
  attendanceService,
  attendanceStatsService,
  shiftsService,
  shiftAssignmentsService,
  weeklyOffsService,
  regularizationRequestsService,
} from "@/lib/hrm/firestore";
import type {
  EmployeeAttendance,
  AttendanceStats,
  Shift,
  ShiftAssignment,
  WeeklyOff,
  RegularizationRequest,
} from "@/types";
import { logAttendanceAudit } from "@/lib/db/attendance-audit";
import { evaluatePunchStatus } from "@/lib/utils/attendance-rules";
import { normalizeAttendanceStatus } from "@/lib/attendance/status";

// ══════════════════════════════════════════════════════════════════
// Attendance Service
// ══════════════════════════════════════════════════════════════════

// ── Shifts ─────────────────────────────────────────────

export async function getShifts(tenantId: string): Promise<Shift[]> {
  return shiftsService.findManyInTenant(tenantId, {
    orderByField: "name",
    orderByDirection: "asc",
  });
}

export async function getShiftById(id: string): Promise<Shift | null> {
  return shiftsService.findById(id);
}

export async function createShift(tenantId: string, data: Partial<Shift>): Promise<Shift> {
  return shiftsService.create({ ...data, tenantId } as any);
}

export async function updateShift(id: string, data: Partial<Shift>): Promise<Shift | null> {
  return shiftsService.update(id, data as any);
}

export async function deleteShift(id: string): Promise<boolean> {
  return shiftsService.delete(id);
}

export async function getShiftAssignments(tenantId: string, userId?: string): Promise<ShiftAssignment[]> {
  const where: any[] = [];
  if (userId) where.push({ field: "userId", op: "==", value: userId });
  return shiftAssignmentsService.findManyInTenant(tenantId, { where });
}

export async function assignEmployeeToShift(
  tenantId: string,
  data: { userId: string; userName?: string; shiftId: string; shiftName?: string; startDate: Date; endDate?: Date }
): Promise<ShiftAssignment> {
  const shift = await shiftsService.findById(data.shiftId);
  const shiftName = shift?.name || data.shiftName || "Standard Shift";
  return shiftAssignmentsService.create({
    tenantId,
    userId: data.userId,
    userName: data.userName || "Employee",
    shiftId: data.shiftId,
    shiftName,
    startDate: data.startDate,
    endDate: data.endDate,
    status: "active",
  } as any);
}

export async function deleteShiftAssignment(id: string): Promise<boolean> {
  return shiftAssignmentsService.delete(id);
}

// ── Weekly Offs ────────────────────────────────────────

export async function getWeeklyOffs(tenantId: string): Promise<WeeklyOff[]> {
  return weeklyOffsService.findManyInTenant(tenantId, {
    orderByField: "name",
    orderByDirection: "asc",
  });
}

export async function getWeeklyOffById(id: string): Promise<WeeklyOff | null> {
  return weeklyOffsService.findById(id);
}

export async function createWeeklyOff(tenantId: string, data: Partial<WeeklyOff>): Promise<WeeklyOff> {
  return weeklyOffsService.create({ ...data, tenantId } as any);
}

export async function updateWeeklyOff(id: string, data: Partial<WeeklyOff>): Promise<WeeklyOff | null> {
  return weeklyOffsService.update(id, data as any);
}

export async function deleteWeeklyOff(id: string): Promise<boolean> {
  return weeklyOffsService.delete(id);
}

// ── Attendance Records ─────────────────────────────────

export async function getAttendanceRecords(
  tenantId: string,
  options: {
    userId?: string;
    date?: string;
    fromDate?: Date;
    toDate?: Date;
    status?: string;
    limitCount?: number;
  } = {}
): Promise<EmployeeAttendance[]> {
  const where: { field: string; op: "==" | ">=" | "<="; value: unknown }[] = [];
  if (options.userId) where.push({ field: "userId", op: "==", value: options.userId });
  if (options.date) where.push({ field: "date", op: "==", value: options.date });
  if (options.status) where.push({ field: "status", op: "==", value: options.status });

  return attendanceService.findManyInTenant(tenantId, {
    where,
    orderByField: "date",
    orderByDirection: "desc",
    limitCount: options.limitCount || 500,
  });
}

export async function getAttendanceById(id: string): Promise<EmployeeAttendance | null> {
  return attendanceService.findById(id);
}

export async function markAttendance(
  tenantId: string,
  data: {
    userId: string;
    date: Date;
    checkIn?: Date;
    checkOut?: Date;
    shiftId?: string;
    workdayType?: EmployeeAttendance["workdayType"];
    source?: EmployeeAttendance["source"];
  }
): Promise<EmployeeAttendance> {
  // Use local date for consistency with what the UI shows
  const dateStr = data.date.getFullYear() + "-" +
    String(data.date.getMonth() + 1).padStart(2, "0") + "-" +
    String(data.date.getDate()).padStart(2, "0");

  // Check if user already has an attendance record for today
  const existing = await attendanceService.findManyInTenant(tenantId, {
    where: [
      { field: "userId", op: "==", value: data.userId },
      { field: "date", op: "==", value: dateStr },
    ],
    limitCount: 1,
  });

  if (existing.length > 0) {
    // Update existing record rather than creating a duplicate
    const record = existing[0];
    const updateData: Partial<EmployeeAttendance> = {};
    if (data.checkIn) updateData.checkIn = data.checkIn;
    if (data.checkOut) updateData.checkOut = data.checkOut;
    if (data.shiftId) updateData.shiftId = data.shiftId;
    if (data.workdayType) updateData.workdayType = data.workdayType;
    if (data.source) updateData.source = data.source;
    if (Object.keys(updateData).length > 0) {
      await attendanceService.update(record.id, updateData as any);
    }
    return { ...record, ...updateData } as EmployeeAttendance;
  }

  // Determine status — canonical enum (G5); legacy lowercase values are
  // converted on write so `attendance.status` holds ONE vocabulary.
  let status: EmployeeAttendance["status"] = "PRESENT" as any;
  if (data.workdayType === "weekly_off") status = "WEEKLY_OFF" as any;
  else if (data.workdayType === "holiday") status = "HOLIDAY" as any;
  else status = normalizeAttendanceStatus(status) as any;

  // A concurrent self-service punch (or another admin marking) can win the
  // unique (tenantId, userId, date) index between the existence check above
  // and this create — merge into the existing record instead of a 500.
  try {
    return await attendanceService.create({
      ...data,
      date: dateStr as any,
      status,
      isLate: false,
      isEarlyDeparture: false,
      tenantId,
    } as any);
  } catch (err: any) {
    if (err?.code !== "ER_DUP_ENTRY" && err?.errno !== 1062) throw err;
    const existing = await attendanceService.findManyInTenant(tenantId, {
      where: [
        { field: "userId", op: "==", value: data.userId },
        { field: "date", op: "==", value: dateStr },
      ],
      limitCount: 1,
    });
    if (existing.length === 0) throw err;
    const record = existing[0];
    const updateData: Partial<EmployeeAttendance> = {};
    if (data.checkIn) updateData.checkIn = data.checkIn;
    if (data.checkOut) updateData.checkOut = data.checkOut;
    if (Object.keys(updateData).length > 0) {
      await attendanceService.update(record.id, updateData as any);
    }
    return { ...record, ...updateData } as EmployeeAttendance;
  }
}

export async function updateAttendance(
  id: string,
  data: Partial<EmployeeAttendance>
): Promise<EmployeeAttendance | null> {
  return attendanceService.update(id, data as any);
}

export async function deleteAttendance(id: string): Promise<boolean> {
  return attendanceService.delete(id);
}

// ── Attendance Stats ───────────────────────────────────

export async function getAttendanceStats(
  tenantId: string,
  userId: string,
  month: number,
  year: number
): Promise<AttendanceStats | null> {
  const stats = await attendanceStatsService.findManyInTenant(tenantId, {
    where: [
      { field: "userId", op: "==", value: userId },
      { field: "month", op: "==", value: month },
      { field: "year", op: "==", value: year },
    ],
    limitCount: 1,
  });
  return stats[0] || null;
}

export async function calculateAttendanceStats(
  tenantId: string,
  userId: string,
  month: number,
  year: number
): Promise<AttendanceStats> {
  const records = await attendanceService.findManyInTenant(tenantId, {
    where: [
      { field: "userId", op: "==", value: userId },
    ],
  });

  const stats: Partial<AttendanceStats> = {
    userId,
    tenantId,
    month,
    year,
    presentDays: 0,
    absentDays: 0,
    lateDays: 0,
    halfDays: 0,
    weeklyOffs: 0,
    holidays: 0,
    leaves: 0,
    overtimeHours: 0,
    totalWorkHours: 0,
  };

  for (const record of records) {
    const d = new Date(record.date as any);
    if (d.getMonth() + 1 !== month || d.getFullYear() !== year) continue;

    // Canonical status (G5): rows written by the legacy lowercase path or
    // migrated by 0007 both land on the same enum here.
    switch (normalizeAttendanceStatus(record.status)) {
      case "PRESENT":
        stats.presentDays!++;
        if (record.isLate) stats.lateDays!++;
        break;
      case "ABSENT":
        stats.absentDays!++;
        break;
      case "HALF_DAY":
        stats.halfDays!++;
        break;
      case "WEEKLY_OFF":
        stats.weeklyOffs!++;
        break;
      case "HOLIDAY":
        stats.holidays!++;
        break;
      case "ON_LEAVE":
        stats.leaves!++;
        break;
    }

    if (record.totalHours) stats.totalWorkHours! += record.totalHours;
    if (record.overtimeHours) stats.overtimeHours! += record.overtimeHours;
  }

  const existing = await getAttendanceStats(tenantId, userId, month, year);
  if (existing) {
    await attendanceStatsService.update(existing.id, stats as any);
    return { ...existing, ...stats } as AttendanceStats;
  }

  return attendanceStatsService.create(stats as any);
}

// ── Regularization ─────────────────────────────────────

export async function getRegularizationRequests(
  tenantId: string,
  userId?: string,
  status?: RegularizationRequest["status"]
): Promise<RegularizationRequest[]> {
  const where: { field: string; op: "=="; value: unknown }[] = [];
  if (userId) where.push({ field: "userId", op: "==", value: userId });
  if (status) where.push({ field: "status", op: "==", value: status });

  return regularizationRequestsService.findManyInTenant(tenantId, {
    where,
    orderByField: "createdAt",
    orderByDirection: "desc",
  });
}

export async function createRegularizationRequest(
  tenantId: string,
  data: Partial<RegularizationRequest>
): Promise<RegularizationRequest> {
  return regularizationRequestsService.create({
    ...data,
    status: "pending",
    tenantId,
  } as any);
}

export async function reviewRegularizationRequest(
  id: string,
  status: "approved" | "rejected",
  reviewerId: string,
  notes?: string
): Promise<RegularizationRequest | null> {
  const existing = await regularizationRequestsService.findById(id);
  if (!existing) return null;

  const updates: any = {
    status,
    reviewedBy: reviewerId,
    reviewedAt: new Date().toISOString(),
    reviewerNotes: notes || undefined,
  };

  const result = await regularizationRequestsService.update(id, updates);

  // Sync with main attendance if approved
  if (status === "approved" && existing.userId && ((existing as any).date || (existing as any).attendanceDate)) {
    const records = await attendanceService.findMany({
      userId: existing.userId,
      date: (existing as any).date ?? (existing as any).attendanceDate ?? null,
    } as any);

    const computeStatus = (checkInVal: any) => {
      if (!checkInVal) return "PRESENT";
      const d = new Date(checkInVal);
      if (isNaN(d.getTime())) {
        const m = String(checkInVal).match(/^(d{1,2}):(d{2})/);
        if (m) {
          const base = new Date("2000-01-01T00:00:00+05:30");
          base.setHours(Number(m[1]), Number(m[2]), 0, 0);
          return normalizeAttendanceStatus(evaluatePunchStatus(base));
        }
        return "PRESENT";
      }
      return normalizeAttendanceStatus(evaluatePunchStatus(d));
    };

    const requestedCheckIn = existing.requestedCheckIn || null;
    const requestedCheckOut = existing.requestedCheckOut || null;

    if (records.length > 0) {
      const attendance: any = records[0];
      const originalCheckIn = attendance.originalCheckIn ?? attendance.checkIn ?? null;
      const originalCheckOut = attendance.originalCheckOut ?? attendance.checkOut ?? null;
      const newCheckIn = requestedCheckIn || attendance.checkIn;
      const newCheckOut = requestedCheckOut || attendance.checkOut;
      const newStatus = computeStatus(newCheckIn);

      await attendanceService.update(attendance.id, {
        checkIn: newCheckIn,
        checkOut: newCheckOut,
        status: newStatus,
        originalCheckIn,
        originalCheckOut,
        isRegularized: true,
        regularizationApprovedAt: new Date().toISOString(),
        regularizationApprovedBy: reviewerId,
        source: "regularization",
      } as any);

      await logAttendanceAudit({
        tenantId: (attendance.tenantId as string) || "default",
        attendanceId: attendance.id,
        userId: existing.userId,
        action: "REGULARIZATION_APPROVE",
        changedBy: reviewerId,
        oldValue: { checkIn: attendance.checkIn, checkOut: attendance.checkOut, status: attendance.status },
        newValue: { checkIn: newCheckIn, checkOut: newCheckOut, status: newStatus },
        reason: notes || existing.reason || null,
        source: "regularization",
        metadata: { regularizationRequestId: id },
      });
    } else {
      const newCheckIn = requestedCheckIn;
      const newCheckOut = requestedCheckOut;
      const newStatus = computeStatus(newCheckIn);
      const created: any = await attendanceService.create({
        userId: existing.userId,
        date: (existing as any).date ?? (existing as any).attendanceDate ?? null,
        checkIn: newCheckIn,
        checkOut: newCheckOut,
        status: newStatus,
        isRegularized: true,
        regularizationApprovedAt: new Date().toISOString(),
        regularizationApprovedBy: reviewerId,
        source: "regularization",
      } as any);

      await logAttendanceAudit({
        tenantId: (created?.tenantId as string) || "default",
        attendanceId: created?.id || null,
        userId: existing.userId,
        action: "REGULARIZATION_APPROVE",
        changedBy: reviewerId,
        newValue: { checkIn: newCheckIn, checkOut: newCheckOut, status: newStatus },
        reason: notes || existing.reason || null,
        source: "regularization",
        metadata: { regularizationRequestId: id, created: true },
      });
    }
  } else if (status === "rejected") {
    await logAttendanceAudit({
      tenantId: "default",
      attendanceId: null,
      userId: existing.userId,
      action: "REGULARIZATION_REJECT",
      changedBy: reviewerId,
      oldValue: { status: existing.status },
      newValue: { status: "rejected" },
      reason: notes || null,
      source: "regularization",
      metadata: { regularizationRequestId: id, date: (existing as any).date ?? (existing as any).attendanceDate ?? null },
    });
  }

  return result;
}

// ── Dashboard ──────────────────────────────────────────

export async function getAttendanceDashboard(
  tenantId: string,
  date: Date = new Date()
): Promise<{
  present: number;
  absent: number;
  late: number;
  onLeave: number;
  total: number;
  percentage: number;
}> {
  // Convert Date to local date string for matching
  const dateStr = date.getFullYear() + "-" +
    String(date.getMonth() + 1).padStart(2, "0") + "-" +
    String(date.getDate()).padStart(2, "0");
  const records = await attendanceService.findManyInTenant(tenantId, {
    where: [{ field: "date", op: "==", value: dateStr }],
  });

  const total = records.length;
  const present = records.filter((r) => normalizeAttendanceStatus(r.status) === "PRESENT").length;
  const absent = records.filter((r) => normalizeAttendanceStatus(r.status) === "ABSENT").length;
  const late = records.filter((r) => r.isLate).length;
  const onLeave = records.filter((r) => normalizeAttendanceStatus(r.status) === "ON_LEAVE").length;

  return {
    present,
    absent,
    late,
    onLeave,
    total,
    percentage: total > 0 ? Math.round((present / total) * 100) : 0,
  };
}
