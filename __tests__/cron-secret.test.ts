import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

// ══════════════════════════════════════════════════════════════════
// S1 regression guard: the cron secret must never have a committed default.
// ══════════════════════════════════════════════════════════════════

const ROOT = path.resolve(__dirname, "..");
const FILES = [
  "app/api/hrm/v2/cron/run/route.ts",
  "scripts/cron-runner.js",
  ".env.example",
];

describe("cron secret hygiene (S1)", () => {
  it("no hardcoded cron secret literal in source", () => {
    for (const rel of FILES) {
      const content = readFileSync(path.join(ROOT, rel), "utf8");
      expect(content, `${rel} must not contain the literal default secret`).not.toContain(
        "skora-hrms-cron-secret"
      );
    }
  });

  it("cron route fails closed when CRON_SECRET is unset", () => {
    const content = readFileSync(
      path.join(ROOT, "app/api/hrm/v2/cron/run/route.ts"),
      "utf8"
    );
    // Must fall back to EMPTY STRING, never a literal.
    expect(content).toMatch(/process\.env\.CRON_SECRET \|\| ""/);
  });

  it("cron runner exits when CRON_SECRET is unset", () => {
    const content = readFileSync(path.join(ROOT, "scripts/cron-runner.js"), "utf8");
    expect(content).toMatch(/process\.exit\(1\)/);
    expect(content).toMatch(/process\.env\.CRON_SECRET/);
    // The CRON_SECRET line must have no fallback literal.
    const line = content.split("\n").find((l) => l.includes("process.env.CRON_SECRET"));
    expect(line).toBeDefined();
    expect(line!).not.toMatch(/\|\|/);
  });
});
