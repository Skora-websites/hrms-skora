// ══════════════════════════════════════════════════════════════════
// Canonical attendance status (G5 — single vocabulary)
// ══════════════════════════════════════════════════════════════════
// Before 2026-12-07 the codebase held THREE status vocabularies across the
// punch-card path (UPPERCASE), the service path (lowercase) and the
// auto-punchout cron. Every write and every read now funnels through
// normalizeAttendanceStatus() so the `attendance.status` column holds
// exactly one enum. Migration 0007 converted historical rows.
//
// Edge-safe: pure data + pure functions, no imports.

export const ATTENDANCE_STATUSES = [
  "PRESENT",
  "LATE",
  "HALF_DAY",
  "ABSENT",
  "WEEKLY_OFF",
  "HOLIDAY",
  "ON_LEAVE",
  "REGULARIZATION_PENDING",
] as const;

export type CanonicalAttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

const LEGACY_STATUS_MAP: Record<string, CanonicalAttendanceStatus> = {
  // canonical passthrough
  present: "PRESENT",
  late: "LATE",
  half_day: "HALF_DAY",
  halfday: "HALF_DAY",
  absent: "ABSENT",
  weekly_off: "WEEKLY_OFF",
  week_off: "WEEKLY_OFF",
  weeklyoff: "WEEKLY_OFF",
  holiday: "HOLIDAY",
  on_leave: "ON_LEAVE",
  regularization_pending: "REGULARIZATION_PENDING",
  regularizationpending: "REGULARIZATION_PENDING",
  // legacy punch-card values (already canonical, lowercase guard)
  "present ": "PRESENT",
  // legacy Firestore lifecycle values that were never punch statuses
  wfh: "PRESENT",
  work_from_home: "PRESENT",
};

/**
 * Normalize any historical/legacy status value to the canonical enum.
 * Unknown values pass through unchanged (upper-cased) so no data is
 * silently relabelled; callers treat non-canonical results as ABSENT-ish
 * via `isPresentish`/switch defaults.
 */
export function normalizeAttendanceStatus(
  raw: unknown
): CanonicalAttendanceStatus | string {
  if (raw === null || raw === undefined) return "ABSENT";
  const key = String(raw).trim().toLowerCase().replace(/[\s-]+/g, "_");
  const mapped = LEGACY_STATUS_MAP[key];
  if (mapped) return mapped;
  const upper = String(raw).trim().toUpperCase();
  return (ATTENDANCE_STATUSES as readonly string[]).includes(upper) ? (upper as CanonicalAttendanceStatus) : upper;
}

/** Statuses that count as "showed up for work" for dashboards. */
export function isPresentish(status: string): boolean {
  const s = normalizeAttendanceStatus(status);
  return s === "PRESENT" || s === "LATE" || s === "HALF_DAY" || s === "ON_LEAVE";
}
