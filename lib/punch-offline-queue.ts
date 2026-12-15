"use client";

import { punchInAction, punchOutAction, submitEarlyDepartureAction, updateAUXStateAction } from "@/lib/actions/attendance-actions";

/**
 * Offline punch queue.
 *
 * When the device is offline, punch attempts are stored locally (with their
 * GPS evidence captured at punch time) and replayed automatically when
 * connectivity returns. Per product decision, the RECORDED punch time is the
 * sync time — the server stamps it, so there is no client-timestamp trust.
 *
 * The queue lives in localStorage: it survives reloads, is per-device, and
 * never leaves the device until a successful sync.
 */

const KEY = "hrms-punch-queue";

export type QueuedPunchKind = "punch-in" | "punch-out" | "aux";

export interface QueuedPunch {
  id: string;
  kind: QueuedPunchKind;
  /** Exactly the payload the server action needs, captured at punch time. */
  payload: Record<string, unknown>;
  queuedAt: string;
}

type Listener = () => void;
const listeners = new Set<Listener>();

function read(): QueuedPunch[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(window.localStorage.getItem(KEY) || "[]") as QueuedPunch[];
  } catch {
    return [];
  }
}

function write(queue: QueuedPunch[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(queue));
  } catch {
    // storage full/blocked — nothing safe to do
  }
  listeners.forEach((fn) => fn());
}

export function subscribeQueue(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getQueuedCount(): number {
  return read().length;
}

export function queuePunch(kind: QueuedPunchKind, payload: Record<string, unknown>): void {
  const queue = read();
  queue.push({
    id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
    kind,
    payload,
    queuedAt: new Date().toISOString(),
  });
  write(queue);
}

/** Network-shaped failures are queueable; server rejections are not. */
export function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return err instanceof TypeError; // fetch() network failure shape
}

export interface ReplayHandlers {
  onSynced?: (item: QueuedPunch) => void;
  onRejected?: (item: QueuedPunch, reason: string) => void;
}

/**
 * Replay queued punches in order. Stops at the first still-offline failure
 * (the rest of the queue keeps its order for the next attempt). Server
 * REJECTIONS (geofence, validation) are dropped and surfaced via onRejected
 * — retrying them can never succeed.
 */
export async function replayQueue(handlers?: ReplayHandlers): Promise<number> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return 0;
  const queue = read();
  if (queue.length === 0) return 0;

  let synced = 0;
  let processed = 0;

  for (const item of queue) {
    try {
      const payload = item.payload as any;
      const res =
        item.kind === "punch-in"
          ? await punchInAction(payload)
          : item.kind === "aux"
            ? await updateAUXStateAction(payload.userId, payload.dateStr, payload.newState)
            : await (async () => {
                if (payload.earlyReason) {
                  await submitEarlyDepartureAction(payload.userId, payload.dateStr, payload.earlyReason);
                }
                return punchOutAction(payload.userId, payload.dateStr, payload.location);
              })();

      if (res?.success) {
        synced++;
        handlers?.onSynced?.(item);
      } else {
        handlers?.onRejected?.(item, res?.error || "Rejected by server");
      }
      processed++;
    } catch (err) {
      if (isNetworkError(err)) {
        // Still offline — keep this item and everything after it, in order.
        const remaining = queue.slice(processed);
        write(remaining);
        return synced;
      }
      handlers?.onRejected?.(item, String((err as Error)?.message || err));
      processed++;
    }
  }

  write(queue.slice(processed));
  return synced;
}
