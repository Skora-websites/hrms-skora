import { getDb } from "./mongo-helper";

export type AttendanceStatus = "PRESENT" | "LATE" | "HALF_DAY" | "ABSENT" | "REGULARIZATION_PENDING";
export type AUXState = "active" | "on_break" | "meeting";
export interface AUXEntry { state: AUXState; startTime: string; endTime?: string; }
export interface AttendanceRecord {
  _id?: string;
  tenantId?: string;
  userId: string;
  userName: string;
  userEmail: string;
  employeeCode?: string;
  department?: string;
  date: string;
  punchInTime: string;
  punchOutTime?: string;
  location?: string;
  status: AttendanceStatus;
  workHours?: number;
  managerId?: string;
  createdAt?: string;
  auxState?: AUXState;
  auxHistory?: AUXEntry[];
  totalBreakMinutes?: number;
  effectiveWorkMinutes?: number;
  source?: string;
  workLocation?: string;
  currentLocation?: Record<string, unknown>;
  geoInDistanceMeters?: number | null;
  geoInValid?: boolean | null;
  geoOutDistanceMeters?: number | null;
  geoOutValid?: boolean | null;
  isAutoClosed?: boolean;
  autoCloseReason?: string | null;
  originalCheckIn?: string | null;
  originalCheckOut?: string | null;
  earlyDepartureRequested?: boolean;
  earlyDepartureReason?: string | null;
}

/**
 * Date key used to bucket attendance records. Attendance is keyed by the
 * calendar date in the office timezone (Asia/Kolkata, IST) so that a punch-in
 * at e.g. 09:55 IST or 22:30 IST lands on the same day the employee and the
 * dashboard consider "today", regardless of the server's UTC clock.
 */
export const ATTENDANCE_TIMEZONE = "Asia/Kolkata";

export function attendanceDateKey(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: ATTENDANCE_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Current time-of-day in IST as decimal hours (e.g. 10:30 -> 10.5). */
export function istHour(date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: ATTENDANCE_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
  const [h, m] = parts.split(":").map(Number);
  return h + m / 60;
}

// Status thresholds in IST: on/before office lateAfter PRESENT, by halfDayAfter LATE, else HALF_DAY.
// lateAfter and halfDayAfter come from the CEO's office-rules settings when available (cached
// 60s); otherwise the historical 10:30 / 14:30 defaults apply.
export function calculateAttendanceStatus(
  punchInDate: Date,
  lateAfterHours = 10.5,
  halfDayAfterHours = 14.5
): AttendanceStatus {
  const h = istHour(punchInDate);
  if (h <= lateAfterHours) return "PRESENT";
  if (h <= halfDayAfterHours) return "LATE";
  return "HALF_DAY";
}

export interface OfficeRulesLite {
  lateAfter?: number;
  halfDayAfter?: number;
  requiredHours?: number;
  breakAllowance?: number;
  meetingCountsAsWork?: boolean;
}

let officeRulesCache: { rules: OfficeRulesLite; at: number } | null = null;

/**
 * Read the CEO-configured office rules (settings → super_admin, legacy
 * super_admin_system) for attendance computation. Cached 60s; falls back to
 * an empty object (→ built-in defaults) when unset or the DB is unreachable.
 */
export async function getOfficeRules(): Promise<OfficeRulesLite> {
  const now = Date.now();
  if (officeRulesCache && now - officeRulesCache.at < 60_000) return officeRulesCache.rules;
  let rules: OfficeRulesLite = {};
  try {
    const db = await getDb();
    if (db) {
      // Current key wins; the stale legacy doc is only a fallback.
      let doc = await db.collection("settings").findOne({ key: "super_admin" });
      if (!doc?.settings?.officeRules) {
        const legacy = await db.collection("settings").findOne({ key: "super_admin_system" });
        if (legacy?.settings?.officeRules) doc = legacy;
      }
      const or = doc?.settings?.officeRules;
      if (or && typeof or === "object") {
        rules = {
          lateAfter: typeof or.lateAfter === "number" ? or.lateAfter : undefined,
          halfDayAfter: typeof or.halfDayAfter === "number" ? or.halfDayAfter : undefined,
          requiredHours: typeof or.requiredHours === "number" ? or.requiredHours : undefined,
          breakAllowance: typeof or.breakAllowance === "number" ? or.breakAllowance : undefined,
          meetingCountsAsWork: typeof or.meetingCountsAsWork === "boolean" ? or.meetingCountsAsWork : undefined,
        };
      }
    }
  } catch {
    // fall back to defaults
  }
  officeRulesCache = { rules, at: now };
  return rules;
}
export function calculateEffectiveWorkMinutes(auxHistory: AUXEntry[], meetingCountsAsWork = true): number { let totalMs = 0; const now = Date.now(); for (const e of auxHistory) if (e.state === "active" || (meetingCountsAsWork && e.state === "meeting")) totalMs += new Date(e.endTime || new Date(now).toISOString()).getTime() - new Date(e.startTime).getTime(); return Math.max(0, Math.round(totalMs / 60000)); }
export function calculateBreakMinutes(auxHistory: AUXEntry[]): number { let totalMs = 0; const now = Date.now(); for (const e of auxHistory) if (e.state === "on_break") totalMs += new Date(e.endTime || new Date(now).toISOString()).getTime() - new Date(e.startTime).getTime(); return Math.max(0, Math.round(totalMs / 60000)); }

/**
 * Net effective minutes after the break-allowance rule: breaks beyond the
 * configured daily allowance deduct from effective work time.
 */
export function applyBreakAllowance(effectiveWorkMinutes: number, totalBreakMinutes: number, breakAllowanceMinutes = 30): number {
  const excess = Math.max(0, totalBreakMinutes - breakAllowanceMinutes);
  return Math.max(0, effectiveWorkMinutes - excess);
}

/** Normalize any auxHistory shape coming back from Mongo (dates may be strings or Date objects). */
function normalizeAuxHistory(raw: unknown): AUXEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((e): e is Record<string, unknown> => Boolean(e) && typeof e === "object")
    .map((e) => ({
      state: (e.state === "on_break" || e.state === "meeting" ? e.state : "active") as AUXState,
      startTime: new Date(e.startTime as string | number | Date).toISOString(),
      endTime: e.endTime ? new Date(e.endTime as string | number | Date).toISOString() : undefined,
    }));
}

/** Ensure every mapped record carries the AUX fields the UI needs. */
function withAuxFields(d: Record<string, unknown> | AttendanceRecord): AttendanceRecord {
  const src = d as Record<string, unknown>;
  return {
    ...(src as unknown as AttendanceRecord),
    _id: String(src._id),
    auxState: (src.auxState as AUXState) || "active",
    auxHistory: normalizeAuxHistory(src.auxHistory),
    totalBreakMinutes: (src.totalBreakMinutes as number) || 0,
    effectiveWorkMinutes: (src.effectiveWorkMinutes as number) || 0,
    createdAt: src.createdAt ? new Date(src.createdAt as Date | string).toISOString() : new Date().toISOString(),
  };
}

// Match a user's record for a given IST date regardless of tenantId state
// (older docs may be missing the field entirely — $in never matches missing).
/** Build the Mongo filter for one user's attendance on an office-calendar date. */
export function userDateQuery(userId: string, date: string, tenantId?: string) {
  return {
    userId,
    date,
    ...(tenantId
      ? { $or: [{ tenantId }, { tenantId: "default" }, { tenantId: { $exists: false } }] }
      : {}),
  };
}

export async function getAttendanceRecords(filter?: { userId?: string; date?: string; tenantId?: string; managerId?: string }): Promise<AttendanceRecord[]> {
  const db = await getDb();
  if (!db) return [];
  const query: Record<string, unknown> = {};
  // Match on tenantId when the caller supplies one; otherwise do NOT filter by
  // tenant at all — the auth layer already scopes users, and hard-failing on a
  // missing/stale tenantId here silently hides real attendance rows.
  if (filter?.tenantId) query.tenantId = filter.tenantId;
  if (filter?.userId) query.userId = filter.userId;
  if (filter?.date) query.date = filter.date;
  if (filter?.managerId) query.managerId = filter.managerId;
  const docs = await db.collection("attendance").find(query).sort({ date: -1, punchInTime: -1 }).toArray();
  return docs.map((d) => withAuxFields(d as unknown as Record<string, unknown>));
}

export async function recordPunchIn(data: {
  userId: string;
  userName: string;
  userEmail: string;
  employeeCode?: string;
  status?: string;
  tenantId?: string;
  managerId?: string;
  location?: string;
  workLocation?: string;
  currentLocation?: Record<string, unknown>;
  source?: string;
  geoInDistanceMeters?: number | null;
  geoInValid?: boolean | null;
  /** Server-side geofence evaluation verdict (see lib/geofencing.ts). */
  geofence?: Record<string, unknown>;
}): Promise<AttendanceRecord | null> {
  const db = await getDb();
  if (!db) return null;
  const now = new Date();
  const nowISO = now.toISOString();
  const todayStr = attendanceDateKey(now);
  const rules = await getOfficeRules();
  const rawStatus = data.status || calculateAttendanceStatus(now, rules.lateAfter ?? 10.5, rules.halfDayAfter ?? 14.5);
  // "WFH" was never part of AttendanceStatus; GPS-free punches are time-only.
  const status = (rawStatus === "WFH" ? "PRESENT" : rawStatus) as AttendanceStatus;

  const existing = await db.collection("attendance").findOne(userDateQuery(data.userId, todayStr, data.tenantId));
  if (existing) {
    if (!existing.punchOutTime) return withAuxFields(existing as unknown as Record<string, unknown>);
    // Re-punch-in after punch-out - resume the existing record.
    const existingHistory = normalizeAuxHistory(existing.auxHistory);
    const nowISO2 = now.toISOString();
    existingHistory.push({ state: "active", startTime: nowISO2 });
    const update: Record<string, unknown> = {
      $set: {
        punchInTime: nowISO2,
        status,
        auxState: "active",
        auxHistory: existingHistory,
        source: data.source || existing.source || "web",
        ...(data.location ? { location: data.location } : {}),
        ...(data.workLocation ? { workLocation: data.workLocation } : {}),
        ...(data.currentLocation ? { currentLocation: data.currentLocation } : {}),
        ...(data.geoInDistanceMeters !== undefined ? { geoInDistanceMeters: data.geoInDistanceMeters } : {}),
        ...(data.geoInValid !== undefined ? { geoInValid: data.geoInValid } : {}),
        ...(data.geofence ? { geofenceIn: data.geofence } : {}),
        ...(existing.tenantId ? {} : { tenantId: data.tenantId || "default" }),
      },
      $unset: { punchOutTime: "" },
    };
    const updated = await (db.collection("attendance").findOneAndUpdate as (f: object, u: object, o: object) => Promise<Record<string, unknown> | null>)(
      { _id: existing._id },
      update,
      { returnDocument: "after" }
    );
    return updated ? withAuxFields(updated as unknown as Record<string, unknown>) : null;
  }

  const initialAUX: AUXEntry[] = [{ state: "active", startTime: nowISO }];
  const doc = {
    tenantId: data.tenantId || "default",
    userId: data.userId,
    userName: data.userName,
    userEmail: data.userEmail,
    employeeCode: data.employeeCode,
    date: todayStr,
    punchInTime: nowISO,
    location: data.location || "Office",
    workLocation: data.workLocation || "office",
    currentLocation: data.currentLocation,
    status,
    managerId: data.managerId,
    auxState: "active" as AUXState,
    auxHistory: initialAUX,
    totalBreakMinutes: 0,
    effectiveWorkMinutes: 0,
    source: data.source || "web",
    geoInDistanceMeters: data.geoInDistanceMeters ?? null,
    geoInValid: data.geoInValid ?? null,
    ...(data.geofence ? { geofenceIn: data.geofence } : {}),
    createdAt: now,
  };
  // Concurrent punches (double-tap, auto-punch + retry) can both pass the
  // findOne check above; the unique (tenantId, userId, date) index turns the
  // loser into ER_DUP_ENTRY — re-read the winner instead of erroring.
  try {
    const res = await db.collection("attendance").insertOne(doc);
    return { ...doc, _id: res.insertedId.toString(), createdAt: now.toISOString() } as AttendanceRecord;
  } catch (err: any) {
    if (err?.code === "ER_DUP_ENTRY" || err?.errno === 1062) {
      const winner = await db.collection("attendance").findOne(userDateQuery(data.userId, todayStr, data.tenantId));
      return winner ? withAuxFields(winner as unknown as Record<string, unknown>) : null;
    }
    throw err;
  }
}

/**
 * Shared write path for closing an unclosed punch (G5). Used by the
 * auto-punchout cron so ALL punch-record mutations flow through this module
 * instead of ad-hoc `db.collection("attendance").updateOne` calls.
 * Returns true when a record was updated.
 */
export async function closeUnclosedPunch(
  attendanceId: string,
  data: {
    punchOutTime: string;
    workHours: number;
    isAutoClosed: boolean;
    autoCloseReason: string;
    status: AttendanceStatus;
    source: string;
  }
): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const res = await db.collection("attendance").updateOne(
    { _id: attendanceId },
    {
      $set: {
        punchOutTime: data.punchOutTime,
        workHours: data.workHours,
        isAutoClosed: data.isAutoClosed,
        autoCloseReason: data.autoCloseReason,
        status: data.status,
        source: data.source,
        updatedAt: new Date().toISOString(),
      },
    }
  );
  return (res as any)?.modifiedCount > 0;
}

export async function recordPunchOut(userId: string, dateStr: string, tenantId = "default", data?: { geoOutDistanceMeters?: number | null; geoOutValid?: boolean | null; geofence?: Record<string, unknown>; source?: string }): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const now = new Date();
  const nowISO = now.toISOString();
  let record = await db.collection("attendance").findOne({ ...userDateQuery(userId, dateStr, tenantId ?? undefined), punchOutTime: null });
  if (!record) {
    // Midnight cross-over: a punch-in just before 00:00 IST leaves the open
    // record on yesterday's date key, while the client's "today" is already
    // the new day. Fall back to the user's most recent OPEN record in the
    // tenant instead of failing the punch-out outright.
    record = await db.collection("attendance")
      .find({ tenantId: tenantId ?? "default", userId, punchOutTime: null })
      .sort({ punchInTime: -1 })
      .limit(1)
      .toArray()
      .then((rows) => rows[0] ?? null);
  }
  if (!record) return false;
  let history: AUXEntry[] = normalizeAuxHistory(record.auxHistory);
  history = history.map((e: AUXEntry, i: number) => i === history.length - 1 && !e.endTime ? { ...e, endTime: nowISO } : e);
  const rules3 = await getOfficeRules();
  const rawEffective3 = calculateEffectiveWorkMinutes(history, rules3.meetingCountsAsWork ?? true);
  const totalBreakMinutes = calculateBreakMinutes(history);
  const effectiveWorkMinutes = applyBreakAllowance(rawEffective3, totalBreakMinutes, rules3.breakAllowance ?? 30);
  const workHours = Number((effectiveWorkMinutes / 60).toFixed(2));
  const res = await db.collection("attendance").updateOne({ _id: record._id }, { $set: { punchOutTime: nowISO, workHours, auxState: "active", auxHistory: history, totalBreakMinutes, effectiveWorkMinutes, ...(data?.geoOutDistanceMeters !== undefined ? { geoOutDistanceMeters: data.geoOutDistanceMeters } : {}), ...(data?.geoOutValid !== undefined ? { geoOutValid: data.geoOutValid } : {}), ...(data?.geofence ? { geofenceOut: data.geofence } : {}), ...(data?.source ? { source: data.source } : {}) } });
  return res.modifiedCount > 0;
}

export async function recordAUXChange(
  userId: string,
  dateStr: string,
  newState: AUXState,
  tenantId?: string | null
): Promise<AttendanceRecord | null> {
  const db = await getDb();
  if (!db) return null;
  const nowISO = new Date().toISOString();
  const record = await db.collection("attendance").findOne(userDateQuery(userId, dateStr, tenantId ?? undefined));
  if (!record) return null;

  let history: AUXEntry[] = normalizeAuxHistory(record.auxHistory ?? []);
  history = history.map((e: AUXEntry, i: number) =>
    i === history.length - 1 && !e.endTime ? { ...e, endTime: nowISO } : e
  );
  history.push({ state: newState, startTime: nowISO });

  await db.collection("attendance").updateOne(
    { _id: record._id },
    { $set: { auxState: newState, auxHistory: history, updatedAt: nowISO } }
  );

  const updated = await db.collection("attendance").findOne({ _id: record._id });
  return updated ? (withAuxFields(updated as unknown as Record<string, unknown>) as AttendanceRecord) : null;
}
