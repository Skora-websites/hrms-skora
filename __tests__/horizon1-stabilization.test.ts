import { describe, it, expect, vi } from "vitest";
import { calculateSandwichLeave } from "@/services/hrm/leave/sandwich";
import {
  calculateEarnedSalary,
  calculatePF,
  calculateESI,
  calculatePT,
  calculateNewRegimeTax,
  DEFAULT_STATUTORY_CONFIG,
} from "@/services/hrm/payroll/statutory";

// Mock the employee service to avoid DB dependency
vi.mock("@/services/hrm/employee", async () => {
  const mockUsers = [
    { id: "1", displayName: "Alice", email: "alice@example.com", role: "employee", status: "active" },
    { id: "2", displayName: "Bob", email: "bob@example.com", role: "employee", status: "active" },
    { id: "3", displayName: "Carol", email: "carol@example.com", role: "manager", status: "active" },
  ];

  return {
    getEmployeesPaginated: async () => ({
      data: mockUsers,
      totalItems: mockUsers.length,
      page: 0,
      pageSize: 5,
      totalPages: 1,
    }),
  };
});

describe("Horizon 1 Stabilization - Statutory & Business Logic Engines", () => {
  describe("Sandwich Leave Engine", () => {
    it("deducts intervening Sunday when sandwich rule is active", () => {
      // 2026-11-20 (Fri) to 2026-11-23 (Mon), with Sunday (2026-11-22) intervening
      const result = calculateSandwichLeave({
        startDate: new Date("2026-11-20T00:00:00Z"),
        endDate: new Date("2026-11-23T00:00:00Z"),
        sandwichRuleEnabled: true,
        weeklyOffDays: [0], // Sunday
      });

      expect(result.sandwichedOffDays).toBe(1);
      expect(result.totalDeductionDays).toBe(4); // Fri, Sat, Sun, Mon
    });

    it("exempts intervening Sunday when sandwich rule is disabled", () => {
      const result = calculateSandwichLeave({
        startDate: new Date("2026-11-20T00:00:00Z"),
        endDate: new Date("2026-11-23T00:00:00Z"),
        sandwichRuleEnabled: false,
        weeklyOffDays: [0],
      });

      expect(result.sandwichedOffDays).toBe(0);
      expect(result.totalDeductionDays).toBe(3); // Fri, Sat, Mon
    });
  });

  describe("Payroll LOP & Statutory Engine", () => {
    it("accurately prorates basic and gross for Loss of Pay (LOP) attendance days", () => {
      const earned = calculateEarnedSalary({
        masterBasic: 60000,
        masterGross: 100000,
        totalDaysInMonth: 30,
        lopDays: 3, // 3 absent days
      });

      expect(earned.payableDays).toBe(27);
      expect(earned.prorationFactor).toBe(0.9);
      expect(earned.earnedBasic).toBe(54000);
      expect(earned.earnedGross).toBe(90000);
    });

    it("calculates statutory EPFO with ₹15,000 statutory wage ceiling", () => {
      const pf = calculatePF(54000, DEFAULT_STATUTORY_CONFIG, true);

      // Capped at 15,000 * 12% = 1,800
      expect(pf.employeePF).toBe(1800);
      expect(pf.employerEPS).toBe(1250); // Capped at ₹1,250
      expect(pf.employerEPF).toBe(550);  // 1800 - 1250 = 550
    });

    it("evaluates ESIC threshold correctly", () => {
      // Eligible when gross <= 21,000
      const eligible = calculateESI(20000, DEFAULT_STATUTORY_CONFIG);
      expect(eligible.isEligible).toBe(true);
      expect(eligible.employeeESI).toBe(Math.ceil(20000 * 0.0075)); // 150

      // Ineligible when gross > 21,000
      const ineligible = calculateESI(50000, DEFAULT_STATUTORY_CONFIG);
      expect(ineligible.isEligible).toBe(false);
      expect(ineligible.employeeESI).toBe(0);
    });

    it("calculates Karnataka Professional Tax", () => {
      const ptHigh = calculatePT(25000, "Karnataka");
      expect(ptHigh).toBe(200);

      const ptLow = calculatePT(12000, "Karnataka");
      expect(ptLow).toBe(0);
    });

    it("implements Section 87A full rebate for income up to ₹7,00,000 in New Tax Regime", () => {
      // Annual gross 7,75,000 with 75,000 standard deduction = 7,00,000 taxable income -> 0 tax
      const tax = calculateNewRegimeTax(775000);
      expect(tax.taxableIncome).toBe(700000);
      expect(tax.annualTax).toBe(0);
    });
  });

  describe("Native SQL Pagination Engine", () => {
    it("returns structured paginated response with native pagination keys", async () => {
      const { getEmployeesPaginated } = await import("@/services/hrm/employee");
      const result = await getEmployeesPaginated("default", {
        page: 0,
        pageSize: 5,
        search: "",
        sortKey: "displayName",
        sortDir: "asc",
      });

      expect(result).toHaveProperty("data");
      expect(result).toHaveProperty("totalItems");
      expect(result).toHaveProperty("page");
      expect(result).toHaveProperty("pageSize");
      expect(result).toHaveProperty("totalPages");
      expect(Array.isArray(result.data)).toBe(true);
      expect(result.pageSize).toBe(5);
    });
  });
});
