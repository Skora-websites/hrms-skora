import "server-only";
import { getDb } from "@/lib/db/mongo-helper";
import { ObjectId } from "@/lib/db/mysql";

// ══════════════════════════════════════════════════════════════════
// Reporting-line resolution
// ══════════════════════════════════════════════════════════════════
// Canonical: `users.reportingManagerId` (added in migration 0004) holds the
// manager's id. Legacy: `users.reportingManager` held the manager's ObjectId
// OR displayName. Approval scoping MUST prefer the canonical column; the
// legacy match remains only until scripts/backfill-reporting-manager.js has
// run and one release has passed.

export interface ManagerIdentity {
  userId: string;
  displayName?: string | null;
}

/**
 * True when `employeeId`'s reporting line points at `managerId`.
 * Order: reportingManagerId (canonical) → legacy id → legacy displayName.
 */
export async function isDirectReport(
  managerId: string,
  employeeId: string
): Promise<boolean> {
  try {
    const db = await getDb();
    if (!db) return false;
    const employee = await db
      .collection("users")
      .findOne({ _id: new ObjectId(employeeId) });
    if (!employee) return false;
    return managerMatches(employee, managerId);
  } catch {
    return false;
  }
}

/**
 * Check a loaded user document against a manager identity without extra
 * queries — for list-filter paths that already have the manager's own row.
 */
export function managerMatches(
  employeeDoc: Record<string, unknown> | null | undefined,
  managerId: string,
  managerDisplayName?: string | null
): boolean {
  if (!employeeDoc) return false;
  // 1. Canonical column — the only match that should exist after backfill.
  if (employeeDoc.reportingManagerId === managerId) return true;
  // 2. Legacy: manager id stored in the varchar column.
  const rm = employeeDoc.reportingManager;
  if (typeof rm === "string" && rm && rm === managerId) return true;
  // 3. Legacy: display-name match (deprecated — remove after backfill).
  if (
    typeof rm === "string" &&
    rm &&
    managerDisplayName &&
    rm === managerDisplayName
  ) {
    return true;
  }
  return false;
}

/** Fetch a manager's display name for legacy matching (best-effort). */
export async function getManagerDisplayName(
  managerId: string
): Promise<string | null> {
  try {
    const db = await getDb();
    if (!db) return null;
    const mgr = await db
      .collection("users")
      .findOne({ _id: new ObjectId(managerId) });
    return (mgr as any)?.displayName ?? null;
  } catch {
    return null;
  }
}
