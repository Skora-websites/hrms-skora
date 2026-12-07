import "server-only";
import { getDb } from "./mongo-helper";

export type AttendanceAuditAction =
  | "PUNCH_IN"
  | "PUNCH_OUT"
  | "EARLY_DEPARTURE"
  | "AUX_CHANGE"
  | "AUTO_PUNCHOUT"
  | "REGULARIZATION_REQUEST"
  | "REGULARIZATION_APPROVE"
  | "REGULARIZATION_REJECT"
  | "MANUAL_UPDATE";

export interface AttendanceAuditEntry {
  tenantId?: string;
  attendanceId?: string | null;
  userId?: string | null;
  action: AttendanceAuditAction;
  changedBy?: string | null;
  changedByRole?: string | null;
  oldValue?: unknown;
  newValue?: unknown;
  reason?: string | null;
  source?: string | null;
  ipAddress?: string | null;
  metadata?: Record<string, unknown>;
}

function safeJson(value: unknown): string | null {
  if (value === undefined) return null;
  try {
    return JSON.stringify(value ?? null);
  } catch {
    return JSON.stringify({ unserializable: true });
  }
}

export async function logAttendanceAudit(entry: AttendanceAuditEntry): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;

    await db.collection("attendance_audit").insertOne({
      tenantId: entry.tenantId || "default",
      attendanceId: entry.attendanceId ?? null,
      userId: entry.userId ?? null,
      action: entry.action,
      changedBy: entry.changedBy ?? null,
      changedByRole: entry.changedByRole ?? null,
      changedAt: new Date(),
      oldJson: safeJson(entry.oldValue),
      newJson: safeJson(entry.newValue),
      reason: entry.reason ?? null,
      source: entry.source ?? null,
      ipAddress: entry.ipAddress ?? null,
      payload: entry.metadata ? safeJson(entry.metadata) : null,
    } as any);
  } catch (error) {
    // Audit logging must never break attendance flows.
    console.error("[AttendanceAudit] Failed to write audit log:", error);
  }
}
