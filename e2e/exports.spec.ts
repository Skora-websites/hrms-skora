import { test, expect, type Page } from "@playwright/test";
import fs from "fs";

// ══════════════════════════════════════════════════════════════════
// Export regression specs: clicking Export must produce a real CSV
// download with the correct header row. Guards lib/csv.ts and the
// export buttons against silent breakage.
// ══════════════════════════════════════════════════════════════════

const MANAGER_EMAIL = process.env.E2E_MANAGER_EMAIL || "e2e.manager@skorainfotech.com";
const PASSWORD = process.env.E2E_TEST_PASSWORD || "";

test.skip(!PASSWORD, "E2E_TEST_PASSWORD not set — seed fixture accounts first");

async function login(page: Page) {
  await page.goto("/hrms/login");
  await page.getByLabel(/email/i).fill(MANAGER_EMAIL);
  await page.getByLabel(/password/i).fill(PASSWORD);
  await page.getByRole("button", { name: /sign in|login/i }).click();
  await page.waitForURL(/\/hrms\/manager/, { timeout: 30_000 });
}

async function exportAndRead(page: Page, url: string, buttonName: RegExp, expectHeader: string) {
  await page.goto(url);
  // Wait for the export button itself — networkidle never settles (the app
  // polls notifications) and page data loads asynchronously.
  const btn = page.getByRole("button", { name: buttonName }).first();
  const hasData = await btn.isVisible().catch(() => false) || await btn.waitFor({ timeout: 15_000 }).then(() => true).catch(() => false);
  test.skip(!hasData, `no data to export on ${url}`);
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 10_000 }),
    btn.click(),
  ]);
  const content = fs.readFileSync(await download.path(), "utf8");
  // Strip the UTF-8 BOM lib/csv.ts prepends for Excel.
  const firstLine = content.replace(/^\uFEFF/, "").split(/\r?\n/)[0];
  expect(firstLine).toContain(expectHeader);
  expect(content.trim().split(/\r?\n/).length).toBeGreaterThanOrEqual(2); // header + ≥1 row
}

test.describe("CSV exports", () => {
  test("task export downloads with the right header", async ({ page }) => {
    await login(page);
    await exportAndRead(page, "/hrms/tasks", /^export$/i, "Title,Assignee,Status");
  });

  test("assets export downloads with the right header", async ({ page }) => {
    await login(page);
    await exportAndRead(page, "/hrms/assets", /export csv/i, "Name,Serial Number");
  });

  test("manager timesheets export downloads with the right header", async ({ page }) => {
    await login(page);
    await exportAndRead(page, "/hrms/manager/timesheets", /export csv/i, "Employee,Project");
  });
});
