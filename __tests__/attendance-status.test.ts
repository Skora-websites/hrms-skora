import { describe, it, expect } from "vitest";
import {
  normalizeAttendanceStatus,
  isPresentish,
  ATTENDANCE_STATUSES,
} from "@/lib/attendance/status";

describe("normalizeAttendanceStatus (G5 canonical enum)", () => {
  it("maps legacy lowercase service-path values", () => {
    expect(normalizeAttendanceStatus("present")).toBe("PRESENT");
    expect(normalizeAttendanceStatus("late")).toBe("LATE");
    expect(normalizeAttendanceStatus("half_day")).toBe("HALF_DAY");
    expect(normalizeAttendanceStatus("absent")).toBe("ABSENT");
    expect(normalizeAttendanceStatus("week_off")).toBe("WEEKLY_OFF");
    expect(normalizeAttendanceStatus("weekly_off")).toBe("WEEKLY_OFF");
    expect(normalizeAttendanceStatus("holiday")).toBe("HOLIDAY");
    expect(normalizeAttendanceStatus("on_leave")).toBe("ON_LEAVE");
    expect(normalizeAttendanceStatus("regularization_pending")).toBe("REGULARIZATION_PENDING");
  });

  it("maps legacy lifecycle values to their punch meaning", () => {
    expect(normalizeAttendanceStatus("wfh")).toBe("PRESENT");
    expect(normalizeAttendanceStatus("work_from_home")).toBe("PRESENT");
  });

  it("passes canonical values through unchanged", () => {
    for (const s of ATTENDANCE_STATUSES) {
      expect(normalizeAttendanceStatus(s)).toBe(s);
      expect(normalizeAttendanceStatus(s.toLowerCase())).toBe(s);
    }
  });

  it("handles whitespace and hyphen variants", () => {
    expect(normalizeAttendanceStatus("  Present ")).toBe("PRESENT");
    expect(normalizeAttendanceStatus("half-day")).toBe("HALF_DAY");
    expect(normalizeAttendanceStatus("WEEKLY-OFF")).toBe("WEEKLY_OFF");
  });

  it("treats null/undefined as ABSENT", () => {
    expect(normalizeAttendanceStatus(null)).toBe("ABSENT");
    expect(normalizeAttendanceStatus(undefined)).toBe("ABSENT");
  });

  it("does not silently relabel unknown values", () => {
    expect(normalizeAttendanceStatus("active")).toBe("ACTIVE");
    expect(normalizeAttendanceStatus("mystery")).toBe("MYSTERY");
  });

  it("isPresentish counts worked days including leave", () => {
    expect(isPresentish("PRESENT")).toBe(true);
    expect(isPresentish("LATE")).toBe(true);
    expect(isPresentish("HALF_DAY")).toBe(true);
    expect(isPresentish("on_leave")).toBe(true);
    expect(isPresentish("ABSENT")).toBe(false);
    expect(isPresentish("WEEKLY_OFF")).toBe(false);
  });
});
