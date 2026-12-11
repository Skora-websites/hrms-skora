import "server-only";
import { getDb } from "@/lib/db/mongo-helper";
import { DEFAULT_OFFICE_COORDINATES } from "./geofencing";

/**
 * Server-side tenant geofence settings loader.
 *
 * The superadmin settings page persists `settings.geofencing` as
 * `{ enabled, latitude, longitude, radius, allowRemote }` (see
 * app/hrms/superadmin/settings/page.tsx). Enforcement points (punch actions,
 * auto-punchout cron) read through this loader so tenant config actually
 * governs verification instead of the hardcoded DEFAULT_OFFICE_COORDINATES.
 */
export interface TenantGeofenceSettings {
  enabled: boolean;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  maxDriftRadiusMeters: number;
  allowRemote: boolean;
  source: "tenant" | "default";
}

export async function getTenantGeofenceSettings(): Promise<TenantGeofenceSettings> {
  const fallback: TenantGeofenceSettings = {
    enabled: true,
    latitude: DEFAULT_OFFICE_COORDINATES.latitude,
    longitude: DEFAULT_OFFICE_COORDINATES.longitude,
    radiusMeters: DEFAULT_OFFICE_COORDINATES.radiusMeters,
    maxDriftRadiusMeters: DEFAULT_OFFICE_COORDINATES.maxDriftRadiusMeters ?? 250,
    allowRemote: true,
    source: "default",
  };

  try {
    const db = await getDb();
    const doc = await db?.collection("settings").findOne({ key: "super_admin" });
    const g = doc?.settings?.geofencing;
    if (g && typeof g.latitude === "number" && typeof g.longitude === "number") {
      return {
        enabled: g.enabled !== false,
        latitude: g.latitude,
        longitude: g.longitude,
        radiusMeters:
          typeof g.radius === "number" && g.radius > 0
            ? g.radius
            : fallback.radiusMeters,
        maxDriftRadiusMeters: fallback.maxDriftRadiusMeters,
        allowRemote: g.allowRemote !== false,
        source: "tenant",
      };
    }
  } catch {
    // Settings read is best-effort; fall back to defaults rather than
    // blocking punches on a settings outage.
  }
  return fallback;
}
