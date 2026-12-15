import { test, expect, type Page } from "@playwright/test";

// ══════════════════════════════════════════════════════════════════
// Happy path: employee login → punch → apply leave → manager approves.
// Requires the seeded fixture accounts (scripts/seed-e2e-fixtures.js).
//
// Selector note: several form inputs lack label associations (a11y gap
// logged in docs/project-audit.md) — this spec uses type/placeholder/
// visible-scoped locators instead of getByLabel where labels are missing.
// ══════════════════════════════════════════════════════════════════

const EMPLOYEE_EMAIL = process.env.E2E_EMPLOYEE_EMAIL || "e2e.employee@skorainfotech.com";
const MANAGER_EMAIL = process.env.E2E_MANAGER_EMAIL || "e2e.manager@skorainfotech.com";
const PASSWORD = process.env.E2E_TEST_PASSWORD || "";

test.skip(!PASSWORD, "E2E_TEST_PASSWORD not set — seed fixture accounts first");

async function login(page: Page, email: string, dashboard: RegExp) {
  await page.goto("/hrms/login");
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).fill(PASSWORD);
  await page.getByRole("button", { name: /sign in|login/i }).click();
  await page.waitForURL(dashboard, { timeout: 30_000 });
}

test("employee punches in/out and the card reflects it", async ({ page, context }) => {
  // The server rejects evidence-less punches (geofence policy), so the
  // card's GPS capture must succeed — grant and mock office geolocation.
  await context.grantPermissions(["geolocation"], { origin: "http://localhost:3010" });
  await context.setGeolocation({ latitude: 28.6007974, longitude: 77.4323678, accuracy: 15 });

  await login(page, EMPLOYEE_EMAIL, /\/hrms\/employee/);
  await page.goto("/hrms/employee");

  // The punch buttons render only after the attendance fetch resolves —
  // checking isVisible before that silently skips both clicks.
  await expect(page.getByRole("heading", { name: /Daily Attendance and Shift Punch/i })).toBeVisible({ timeout: 20_000 });

  const punchIn = page.getByRole("button", { name: /^punch in$/i });
  const punchOut = page.getByRole("button", { name: /^punch out$/i });

  // Idempotent across runs: ensure a definite end state (punched in).
  if (await punchOut.isVisible().catch(() => false)) {
    await punchOut.click();
    const confirmOut = page.getByRole("button", { name: /confirm.*punch out/i });
    if (await confirmOut.isVisible().catch(() => false)) await confirmOut.click();
    await expect(page.getByText(/punched out/i).first()).toBeVisible({ timeout: 15_000 });
  }
  if (await punchIn.isVisible().catch(() => false)) {
    await punchIn.click();
    const confirmIn = page.getByRole("button", { name: /confirm.*punch in/i });
    if (await confirmIn.isVisible().catch(() => false)) await confirmIn.click();
  }
  await expect(page.getByText(/punched in at:/i)).toBeVisible({ timeout: 15_000 });
});

test("employee applies for leave and manager approves it", async ({ page, browser }) => {
  await login(page, EMPLOYEE_EMAIL, /\/hrms\/employee/);
  await page.goto("/hrms/employee/leaves");

  await page.getByRole("button", { name: /apply leave/i }).first().click();
  // The apply-leave modal's date inputs have no label associations — scope
  // to VISIBLE date inputs inside the open modal.
  const dates = page.locator('input[type="date"]:visible');
  await dates.first().waitFor({ state: "visible", timeout: 15_000 });
  // Unique date per run: repeat runs must not collide with the overlap
  // guard (a pending/approved request from a previous run on the same date
  // would block this application — by design).
  const iso = new Date(Date.now() + (30 + Math.floor(Math.random() * 60)) * 86_400_000)
    .toISOString().slice(0, 10);
  await dates.nth(0).fill(iso);
  await dates.nth(1).fill(iso);
  await page.getByPlaceholder(/reason for leave/i).fill("E2E happy-path leave");
  await page.getByRole("button", { name: /submit/i }).click();
  await expect(page.getByText(/pending/i).first()).toBeVisible({ timeout: 15_000 });

  // ── Manager approves ──
  const mgrContext = await browser.newContext();
  const mgrPage = await mgrContext.newPage();
  await login(mgrPage, MANAGER_EMAIL, /\/hrms\/manager/);
  await mgrPage.goto("/hrms/manager/approvals");
  // Approval items render as cards showing employeeName (not email).
  const card = mgrPage
    .locator("div")
    .filter({ hasText: "E2E Employee" })
    .filter({ has: mgrPage.getByRole("button", { name: /approve/i }) })
    .last();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.getByRole("button", { name: /approve/i }).click();
  await expect(mgrPage.getByText(/approved/i).first()).toBeVisible({ timeout: 15_000 });

  // ── Employee sees the approved status after refresh ──
  await page.reload();
  await expect(page.getByText(/approved/i).first()).toBeVisible({ timeout: 15_000 });
  await mgrContext.close();
});
