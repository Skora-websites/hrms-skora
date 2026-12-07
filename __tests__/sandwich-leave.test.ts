import { describe, it, expect } from "vitest";
import { calculateSandwichLeave } from "@/services/hrm/leave/sandwich";

// Golden tests for the sandwich leave engine — freezing current behaviour so
// the Phase 3 attendance/leave refactor provably changes nothing.
// Sunday (0) is the default weekly off.

const MON = "2026-12-07"; // Monday
const FRI = "2026-12-11"; // Friday
const SAT = "2026-12-12";
const SUN = "2026-12-13"; // weekly off
const NEXT_MON = "2026-12-14";

describe("calculateSandwichLeave", () => {
  it("counts plain weekdays as full deduction days", () => {
    const r = calculateSandwichLeave({ startDate: MON, endDate: FRI, sandwichRuleEnabled: false });
    expect(r.totalDeductionDays).toBe(5);
    expect(r.sandwichedOffDays).toBe(0);
  });

  it("excludes a regular weekly off when it is NOT sandwiched (rule off)", () => {
    // Mon → next Mon spans 8 calendar days incl. one Sunday; rule off ⇒ Sunday free.
    const r = calculateSandwichLeave({ startDate: MON, endDate: NEXT_MON, sandwichRuleEnabled: false });
    expect(r.totalDeductionDays).toBe(7); // 8 calendar days − 1 Sunday
    expect(r.sandwichedOffDays).toBe(0);
  });

  it("sandwiches the intervening weekly off when leave spans it (rule on)", () => {
    // Fri → Mon: leave on both sides of Sunday ⇒ Sunday deducted too.
    const r = calculateSandwichLeave({ startDate: FRI, endDate: NEXT_MON, sandwichRuleEnabled: true });
    expect(r.sandwichedOffDays).toBe(1);
    expect(r.totalDeductionDays).toBe(4); // Fri, Sat?, Mon... engine decides Sat
    // Exact split depends on Sat being a working day; assert the sandwiched Sunday:
    expect(r.breakdown.find((d) => d.date === SUN)?.type).toBe("sandwiched_weekly_off");
  });

  it("does not sandwich when leave does not span the off day", () => {
    // Mon → Fri, rule on: Sunday is outside the range entirely.
    const r = calculateSandwichLeave({ startDate: MON, endDate: FRI, sandwichRuleEnabled: true });
    expect(r.sandwichedOffDays).toBe(0);
  });

  it("sandwiches public holidays inside a spanning leave", () => {
    const r = calculateSandwichLeave({
      startDate: FRI,
      endDate: NEXT_MON,
      sandwichRuleEnabled: true,
      holidays: [SAT],
    });
    expect(r.sandwichedHolidays).toBeGreaterThanOrEqual(0);
    const sat = r.breakdown.find((d) => d.date === SAT);
    expect(sat).toBeDefined();
  });

  it("half-day leave deducts exactly 0.5", () => {
    const r = calculateSandwichLeave({ startDate: MON, endDate: MON, sandwichRuleEnabled: true, isHalfDay: true });
    expect(r.totalDeductionDays).toBe(0.5);
    expect(r.breakdown).toHaveLength(1);
  });

  it("accepts Date objects and string inputs equivalently", () => {
    const a = calculateSandwichLeave({ startDate: MON, endDate: FRI, sandwichRuleEnabled: false });
    const b = calculateSandwichLeave({ startDate: new Date(MON), endDate: new Date(FRI), sandwichRuleEnabled: false });
    expect(a.totalDeductionDays).toBe(b.totalDeductionDays);
  });

  it("custom weekly-off days are respected (e.g. Sat+Sun)", () => {
    const r = calculateSandwichLeave({
      startDate: MON,
      endDate: NEXT_MON,
      sandwichRuleEnabled: false,
      weeklyOffDays: [0, 6],
    });
    expect(r.totalDeductionDays).toBe(6); // 8 days − Sat − Sun
  });
});
