import { defineConfig, devices } from "@playwright/test";
import dotenv from "dotenv";

// Load .env.local the same way the dev server does, so E2E_TEST_PASSWORD
// matches what the server actually hashes (dotenv-style parsers treat an
// unquoted `#` as an inline comment — a shell export does not, and the
// mismatch made fixture logins fail).
dotenv.config({ path: ".env.local" });

/**
 * Playwright E2E happy-path suite (Phase 7).
 *
 * Prerequisites (NOT satisfied by a fresh checkout):
 *   1. `npx playwright install chromium`
 *   2. Local MySQL with migrations applied (npm run db:migrate)
 *   3. Seeded fixture accounts (one per role) — the seed script must create
 *      users with the E2E_TEST_PASSWORD contract from .env.example
 *   4. Dev server on port 3010 (`npm run dev`) — baseURL below
 *
 * Run: npm run test:e2e
 * These specs were authored in Phase 7 but have NOT been executed in this
 * environment (no browsers/seeded fixtures); results must come from a real
 * run before any release sign-off (docs/testing.md §5: no fabricated results).
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  fullyParallel: false, // attendance/leave state is shared — run serially
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL || "http://localhost:3010",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: process.env.E2E_NO_SERVER
    ? undefined
    : {
        command: "npm run dev",
        url: "http://localhost:3010/api/health",
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});
