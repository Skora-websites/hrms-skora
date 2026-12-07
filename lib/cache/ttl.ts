import "server-only";

// ══════════════════════════════════════════════════════════════════
// Tiny TTL cache (Phase 6)
// ══════════════════════════════════════════════════════════════════
// For low-churn, high-read reference data only (org tree, leave types).
// Deliberately NOT a general cache: business data (balances, statuses)
// must never be served stale. Per-instance memory (serverless: per-lambda)
// is fine for this class of data; no Redis dependency added.

interface Entry<T> {
  value: T;
  expiresAt: number;
}

const store = new Map<string, Entry<unknown>>();

export function cached<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    return Promise.resolve(hit.value as T);
  }
  return loader().then((value) => {
    store.set(key, { value, expiresAt: Date.now() + ttlMs });
    return value;
  });
}

/** Call after any write to the cached entity type. */
export function invalidateCache(prefix: string): void {
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) store.delete(key);
  }
}
