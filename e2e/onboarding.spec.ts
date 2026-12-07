import { test, expect, type Page } from "@playwright/test";

// ══════════════════════════════════════════════════════════════════
// Happy path: candidate registration → HR approves onboarding →
// first login forces password change.
//
// NOTE: the registration form's inputs have no labels/name attributes
// (accessibility gap logged in docs/project-audit.md), so this spec fills
// fields structurally: by input type, position, and placeholder.
// ══════════════════════════════════════════════════════════════════

const HR_EMAIL = process.env.E2E_HR_EMAIL || "e2e.hr@skorainfotech.com";
const PASSWORD = process.env.E2E_TEST_PASSWORD || "";
const CANDIDATE_EMAIL = `e2e.candidate.${Date.now()}@skorainfotech.com`;

test.skip(!PASSWORD, "E2E_TEST_PASSWORD not set — seed fixture accounts first");

const DEPARTMENT = "Software Development";
const DESIGNATION = "Software Engineer";

/** Fill the statutory registration form. Per the form's own copy, ONLY the
 * email is required ("everything else is optional") — so the minimal valid
 * path is email + department + designation. Filling every optional field
 * proved fragile (unlabeled inputs, conditional sections) and is out of
 * scope for a happy-path E2E. */
async function fillRegistrationForm(page: Page) {
  await page.locator('input[type="email"]').first().fill(CANDIDATE_EMAIL);
  const selects = page.locator("select");
  const selectCount = await selects.count();
  let deptDone = false;
  for (let i = 0; i < selectCount && !deptDone; i++) {
    const s = selects.nth(i);
    if ((await s.locator(`option[value="${DEPARTMENT}"]`).count()) > 0) {
      await s.selectOption(DEPARTMENT);
      deptDone = true;
    }
  }
  if (!deptDone) throw new Error(`department option "${DEPARTMENT}" not found in any select`);
  for (let i = 0; i < selectCount; i++) {
    const s = selects.nth(i);
    const opt = s.locator(`option[value="${DESIGNATION}"]`);
    if ((await opt.count()) > 0) {
      await s.selectOption(DESIGNATION).catch(async () => {
        await opt.waitFor({ state: "attached", timeout: 5000 });
        await s.selectOption(DESIGNATION);
      });
      break;
    }
  }
}

test("onboarding invite → HR approval → forced password change", async ({ page, browser }) => {
  test.setTimeout(180_000);

  // ── 1. Candidate registers (statutory form) ──
  await page.goto("/hrms/register");
  await expect(page.getByRole("heading", { name: /onboarding form/i })).toBeVisible();
  await fillRegistrationForm(page);
  await page.getByRole("button", { name: /submit/i }).click();
  // Success is signalled by redirecting to the login page ("Welcome back").
  await page.waitForURL(/\/hrms\/login/, { timeout: 20_000 });

  // ── 2. HR approves from the onboarding queue ──
  await page.goto("/hrms/login");
  await page.getByLabel(/email/i).fill(HR_EMAIL);
  await page.getByLabel(/password/i).fill(PASSWORD);
  await page.getByRole("button", { name: /sign in|login/i }).click();
  await page.waitForURL(/hr-admin/, { timeout: 20_000 });
  await page.goto("/hrms/onboarding");
  const row = page.locator(`tr:has-text("${CANDIDATE_EMAIL}")`).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.getByRole("button", { name: /approve/i }).click();
  await expect(page.getByText(/approved/i).first()).toBeVisible({ timeout: 15_000 });

  // ── 3. Candidate first login → forced password change fence ──
  // Fresh context: the proxy redirects signed-in users away from auth routes,
  // so the candidate MUST log in from an unauthenticated session.
  const candContext = await browser.newContext();
  const candPage = await candContext.newPage();
  await candPage.goto("/hrms/login");
  await candPage.getByLabel(/email/i).fill(CANDIDATE_EMAIL);
  // The temp password comes from the documented E2E contract: with
  // E2E_TEST_PASSWORD set, onboarding approvals use it as the temp password
  // (app/api/hrm/v2/onboarding/route.ts) instead of emailing a random one.
  await candPage.getByLabel(/password/i).fill(PASSWORD);
  await candPage.getByRole("button", { name: /sign in|login/i }).click();
  await candPage.waitForURL(/force-change-password/, { timeout: 20_000 });
  await expect(candPage.getByRole("heading", { name: /set your new password/i })).toBeVisible();
  await candContext.close();
});
