import { describe, it, expect } from "vitest";
import { cleanValueForSql } from "@/lib/db/mysql";

// Regression coverage for the "Incorrect datetime value: '...T...Z'" class of
// production 500s: services across HRMS stamp timestamps as ISO strings, and
// MySQL strict mode rejects that form in DATETIME columns. cleanValueForSql
// must normalize them exactly like Date objects, and leave everything else
// untouched.
describe("cleanValueForSql datetime normalization", () => {
  it("normalizes an ISO datetime string with millis and Z", () => {
    expect(cleanValueForSql("2026-12-11T12:11:04.828Z")).toBe("2026-12-11 12:11:04.828");
  });

  it("normalizes an ISO datetime string without millis", () => {
    expect(cleanValueForSql("2026-12-11T12:11:04Z")).toBe("2026-12-11 12:11:04");
  });

  it("normalizes an ISO datetime string without Z", () => {
    expect(cleanValueForSql("2026-12-11T12:11:04.828")).toBe("2026-12-11 12:11:04.828");
  });

  it("canonicalizes Date objects identically", () => {
    const d = new Date("2026-12-11T12:11:04.828Z");
    expect(cleanValueForSql(d)).toBe("2026-12-11 12:11:04.828");
  });

  it("leaves plain strings untouched", () => {
    expect(cleanValueForSql("hello world")).toBe("hello world");
    expect(cleanValueForSql("2026-12-11")).toBe("2026-12-11"); // date-only, no T
    expect(cleanValueForSql("2026-12")).toBe("2026-12");       // month key
    expect(cleanValueForSql("TIC-2026-0001")).toBe("TIC-2026-0001");
  });

  it("maps undefined to null", () => {
    expect(cleanValueForSql(undefined)).toBeNull();
  });
});
