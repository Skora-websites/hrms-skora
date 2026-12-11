import { describe, it, expect } from "vitest";
import {
  evaluateGeofencePunch,
  applyGeofencePolicy,
  DEFAULT_OFFICE_COORDINATES,
} from "@/lib/geofencing";

// Office coordinates used across these cases.
const O = DEFAULT_OFFICE_COORDINATES; // ~28.6008, 77.4324, radius 100m, maxDrift 250m

function coordsOffset(metersLat: number) {
  // ~1 degree latitude = 111,320 m
  return { lat: O.latitude + metersLat / 111_320, lng: O.longitude };
}

describe("evaluateGeofencePunch", () => {
  it("verifies an on-premise punch", () => {
    const { lat, lng } = coordsOffset(30);
    const e = evaluateGeofencePunch({ userLat: lat, userLng: lng, accuracyMeters: 10, officeLat: O.latitude, officeLng: O.longitude, officeRadius: O.radiusMeters, maxDriftRadius: O.maxDriftRadiusMeters });
    expect(e.allowed).toBe(true);
    expect(e.tier).toBe("on_premise_gps");
  });

  it("flags an indoor-drift punch for manager approval", () => {
    const { lat, lng } = coordsOffset(180);
    const e = evaluateGeofencePunch({ userLat: lat, userLng: lng, accuracyMeters: 10, officeLat: O.latitude, officeLng: O.longitude, officeRadius: O.radiusMeters, maxDriftRadius: O.maxDriftRadiusMeters });
    expect(e.allowed).toBe(true);
    expect(e.tier).toBe("indoor_drift_exception");
    expect(e.requiresManagerApproval).toBe(true);
  });

  it("rejects a punch far outside the geofence", () => {
    const { lat, lng } = coordsOffset(1000);
    const e = evaluateGeofencePunch({ userLat: lat, userLng: lng, accuracyMeters: 10, officeLat: O.latitude, officeLng: O.longitude, officeRadius: O.radiusMeters, maxDriftRadius: O.maxDriftRadiusMeters });
    expect(e.allowed).toBe(false);
    expect(e.status).toBe("rejected");
  });

  it("rejects a punch with no coordinates", () => {
    const e = evaluateGeofencePunch({ officeLat: O.latitude, officeLng: O.longitude, officeRadius: O.radiusMeters });
    expect(e.status).toBe("rejected");
    expect(e.tier).toBe("outside_geofence");
  });

  it("rejects a mock-location punch outright", () => {
    const { lat, lng } = coordsOffset(10);
    const e = evaluateGeofencePunch({ userLat: lat, userLng: lng, accuracyMeters: 10, isMockLocation: true, officeLat: O.latitude, officeLng: O.longitude, officeRadius: O.radiusMeters });
    expect(e.tier).toBe("spoof_detected");
    expect(e.status).toBe("rejected");
  });

  it("honors a tenant-configured radius", () => {
    const { lat, lng } = coordsOffset(280);
    const e = evaluateGeofencePunch({ userLat: lat, userLng: lng, accuracyMeters: 10, officeLat: O.latitude, officeLng: O.longitude, officeRadius: 300, maxDriftRadius: O.maxDriftRadiusMeters });
    expect(e.allowed).toBe(true);
    expect(e.tier).toBe("on_premise_gps");
  });
});

describe("applyGeofencePolicy", () => {
  const evaluation = (over: Partial<Parameters<typeof evaluateGeofencePunch>[0]> = {}) =>
    evaluateGeofencePunch({ officeLat: O.latitude, officeLng: O.longitude, officeRadius: O.radiusMeters, maxDriftRadius: O.maxDriftRadiusMeters, ...over });

  it("allows outside-geofence punches with coords when remote work is permitted", () => {
    const e = evaluation({ userLat: coordsOffset(1000).lat, userLng: coordsOffset(1000).lng, accuracyMeters: 10 });
    const p = applyGeofencePolicy({ evaluation: e, hasCoordinates: true, allowRemote: true });
    expect(p.allowed).toBe(true);
    expect(p.workLocation).toBe("remote");
  });

  it("rejects outside-geofence punches when remote work is not permitted", () => {
    const e = evaluation({ userLat: coordsOffset(1000).lat, userLng: coordsOffset(1000).lng, accuracyMeters: 10 });
    const p = applyGeofencePolicy({ evaluation: e, hasCoordinates: true, allowRemote: false });
    expect(p.allowed).toBe(false);
  });

  it("rejects a punch with no coordinate evidence even when remote work is permitted", () => {
    const e = evaluation();
    const p = applyGeofencePolicy({ evaluation: e, hasCoordinates: false, allowRemote: true });
    expect(p.allowed).toBe(false);
    expect(p.reason).toMatch(/Location evidence required/i);
  });

  it("always rejects a spoof-flagged punch", () => {
    const e = evaluation({ isMockLocation: true });
    const p = applyGeofencePolicy({ evaluation: e, hasCoordinates: true, allowRemote: true });
    expect(p.allowed).toBe(false);
  });

  it("passes drift exceptions through with manager approval", () => {
    const e = evaluation({ userLat: coordsOffset(180).lat, userLng: coordsOffset(180).lng, accuracyMeters: 10 });
    const p = applyGeofencePolicy({ evaluation: e, hasCoordinates: true, allowRemote: true });
    expect(p.allowed).toBe(true);
    expect(p.workLocation).toBe("office");
    expect(p.requiresManagerApproval).toBe(true);
  });
});
