import { test, expect, type Page } from "@playwright/test";

// ══════════════════════════════════════════════════════════════════
// Regression specs for the one-tap punch, the offline punch queue and
// the kudos sender gate (fixes shipped 2026-12-15).
//
// Requires the seeded fixture accounts (scripts/seed-e2e-fixtures.js)
// and E2E_TEST_PASSWORD — see playwright.config.ts prerequisites.
// Run: npm run test:e2e -- e2e/punch-offline-kudos.spec.ts
// ══════════════════════════════════════════════════════════════════

const EMPLOYEE_EMAIL = process.env.E2E_EMPLOYEE_EMAIL || "e2e.employee@skorainfotech.com";
const MANAGER_EMAIL = process.env.E2E_MANAGER_EMAIL || "e2e.manager@skorainfotech.com";
const PASSWORD = process.env.E2E_TEST_PASSWORD || "";

// The office coordinates used by both the tenant config and the geofence
// default — punching from here keeps the flow on the "office" path.
const OFFICE = { latitude: 28.6007974, longitude: 77.4323678, accuracy: 15 };

test.skip(!PASSWORD, "E2E_TEST_PASSWORD not set — seed fixture accounts first");

async function login(page: Page, email: string, dashboard: RegExp) {
  await page.goto("/hrms/login");
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).fill(PASSWORD);
  await page.getByRole("button", { name: /sign in|login/i }).click();
  await page.waitForURL(dashboard, { timeout: 30_000 });
}

test.describe("kudos sender gate", () => {
  test("employee gets 403 from the kudos send API", async ({ page }) => {
    await login(page, EMPLOYEE_EMAIL, /\/hrms\/employee/);
    const res = await page.request.post("/api/hrm/v2/engage/kudos", {
      data: { receiverId: "000000000000000000000000", points: 10, message: "gate probe" },
    });
    // Must be rejected by the role gate — not 500, not accepted.
    expect([401, 403]).toContain(res.status());
  });

  test("manager can send kudos (non-403 response)", async ({ page }) => {
    await login(page, MANAGER_EMAIL, /\/hrms\/manager/);
    const res = await page.request.post("/api/hrm/v2/engage/kudos", {
      data: { receiverId: "000000000000000000000000", points: 10, message: "gate probe" },
    });
    // Any status except 401/403 proves the role gate passed; an unknown
    // receiver id should yield 400/404 from validation instead.
    expect([401, 403]).not.toContain(res.status());
  });

  test("kudos card hides the allowance for employees", async ({ page }) => {
    await login(page, EMPLOYEE_EMAIL, /\/hrms\/employee/);
    await page.goto("/hrms/employee");
    // The CultureKudosCard renders on the Culture & Kudos tab.
    await page.getByRole("button", { name: /culture/i }).first().click();
    await expect(page.getByText(/Monthly Allowance/)).toHaveCount(0);
    await expect(page.getByText(/Kudos you receive/)).toBeVisible();
    // The dashboard quick-action must be hidden for non-senders too.
    await expect(page.getByRole("button", { name: /send kudos/i })).toHaveCount(0);
  });

  test("kudos card shows the allowance for managers", async ({ page }) => {
    // The CultureKudosCard lives on the employee dashboard; managers view
    // their own profile there too. If the card is absent for managers, the
    // /hrms/employee route must still be reachable for them.
    await login(page, MANAGER_EMAIL, /\/hrms\/manager/);
    const res = await page.goto("/hrms/employee");
    test.skip(!res || res.status() >= 400, "employee dashboard not accessible to managers in this build");
    await page.getByRole("button", { name: /culture/i }).first().click();
    await expect(page.getByText(/Monthly Allowance/)).toBeVisible();
  });
});

test.describe("punch + offline queue", () => {
  test("offline punch queues with evidence and syncs on reconnect", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"], { origin: "http://localhost:3010" });
    await context.setGeolocation(OFFICE);

    await login(page, EMPLOYEE_EMAIL, /\/hrms\/employee/);
    await page.goto("/hrms/employee");

    // Wait for the card's data to load before reading its state — the
    // punch buttons render only after the attendance fetch resolves.
    await expect(page.getByRole("heading", { name: /Daily Attendance and Shift Punch/i })).toBeVisible({ timeout: 20_000 });

    // Self-clean: if the fixture is already punched in from an earlier run,
    // punch out first so this run starts from a clean state.
    const priorPunchOut = page.getByRole("button", { name: /^punch out$/i });
    if (await priorPunchOut.isVisible().catch(() => false)) {
      await priorPunchOut.click();
      const confirm = page.getByRole("button", { name: /confirm & punch out/i });
      if (await confirm.isVisible().catch(() => false)) {
        // The early-departure submit is guarded on a non-empty reason.
        await page.getByPlaceholder(/reason for early departure/i).fill("e2e state reset");
        await confirm.click();
      }
      await expect(priorPunchOut).toBeHidden({ timeout: 15_000 });
    }

    const punchIn = page.getByRole("button", { name: /^punch in$/i });
    // Wait for the post-punch-out refresh to settle: either the Punch In
    // button returns (clean day) or the "Out:" time renders (cycle done).
    await page.getByText(/Out: \d/).or(punchIn).first().waitFor({ timeout: 15_000 });
    const dayComplete = !(await punchIn.isVisible().catch(() => false));
    test.skip(dayComplete, "fixture already has a complete punch cycle today — clear its attendance row to rerun");
    await expect(punchIn).toBeVisible({ timeout: 15_000 });

    // Go offline BEFORE the punch so the attempt is queued, not sent.
    await context.setOffline(true);
    await punchIn.click();
    await expect(page.getByText(/punch queued/i).first()).toBeVisible({ timeout: 20_000 });

    // Back online — the provider replays and syncs the queued punch.
    await context.setOffline(false);
    await expect(page.getByText(/queued punch synced/i)).toBeVisible({ timeout: 30_000 });

    // The card should now reflect the punched-in state.
    await page.reload();
    await expect(
      page.getByRole("button", { name: /^punch out$/i }).or(page.getByText(/punched in|in office|remote/i)).first()
    ).toBeVisible({ timeout: 20_000 });

    // Restore state for the fixture account.
    const punchOut = page.getByRole("button", { name: /^punch out$/i });
    if (await punchOut.isVisible().catch(() => false)) {
      await punchOut.click();
      // Early-departure prompt appears during office hours.
      const confirm = page.getByRole("button", { name: /confirm & punch out/i });
      if (await confirm.isVisible().catch(() => false)) await confirm.click();
    }
  });

  test("punch card renders with geofence status", async ({ page }) => {
    await login(page, EMPLOYEE_EMAIL, /\/hrms\/employee/);
    await page.goto("/hrms/employee");

    // The card must render its geofence row (the GPS-distance row itself
    // only appears after a punch attempt captures a fix).
    await expect(page.getByText(/GPS Geofencing Active/i)).toBeVisible({ timeout: 15_000 });
  });
});
