/* Verify CSV exports download with real content: tasks + timesheets + assets + performance. */
const { chromium } = require("@playwright/test");

(async () => {
  require("dotenv").config({ path: ".env.local" });
  const browser = await chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto("http://localhost:3010/hrms/login");
  await page.getByLabel(/email/i).fill("e2e.manager@skorainfotech.com");
  await page.getByLabel(/password/i).fill(process.env.E2E_TEST_PASSWORD);
  await page.getByRole("button", { name: /sign in|login/i }).click();
  await page.waitForURL(/\/hrms\/manager/, { timeout: 30000 });
  console.log("logged in as manager");

  async function testExport(page, url, buttonName, expectHeader) {
    await page.goto("http://localhost:3010" + url);
    await page.waitForLoadState("networkidle");
    const btn = page.getByRole("button", { name: buttonName }).first();
    if (!(await btn.isVisible().catch(() => false))) {
      console.log(`${url}: no export button visible (maybe empty data) — SKIP`);
      return;
    }
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 10000 }),
      btn.click(),
    ]);
    const path = await download.path();
    const fs = require("fs");
    const content = fs.readFileSync(path, "utf8");
    const ok = content.includes(expectHeader);
    console.log(`${url}: downloaded "${download.suggestedFilename()}" ${content.split("\n").length - 1} rows, header-ok=${ok}`);
    if (!ok) console.log("  first line:", content.split("\n")[0].slice(0, 120));
  }

  await testExport(page, "/hrms/manager/timesheets", /export csv/i, "Employee");
  await testExport(page, "/hrms/tasks", /export/i, "Title");
  await testExport(page, "/hrms/assets", /export csv/i, "Name");
  await testExport(page, "/hrms/performance", /export csv/i, "Type");

  await browser.close();
})();
