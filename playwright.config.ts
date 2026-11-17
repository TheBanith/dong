import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright E2E (test-plan §6, task T10.3) — the harness whose absence was
 * a known gap at the Financial Gate.
 *
 * - Runs against the PRODUCTION build (`next start`) on port 3100, backed
 *   by the dedicated `dong_e2e` database (see tests/e2e/global-setup.ts) —
 *   never dong_dev / dong_test.
 * - Persian-first defaults: fa-IR locale, Asia/Tehran timezone; pages are
 *   RTL by construction (root layout), and the specs assert dir=rtl.
 * - One worker, serial specs: scenarios build shared state (one group,
 *   two registered users) and the auth rate limits (AUTH-5) forbid
 *   per-test logins — sessions are seeded once in global setup.
 * - Build first: `npm run build` (the `test:e2e` script chains it).
 */
const PORT = 3100;
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "*.spec.ts",
  globalSetup: "./tests/e2e/global-setup.ts",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    locale: "fa-IR",
    timezoneId: "Asia/Tehran",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"] },
      testMatch: "dong.spec.ts",
    },
    {
      name: "mobile",
      use: { ...devices["Pixel 7"] },
      testMatch: "mobile.spec.ts",
    },
  ],
  webServer: {
    // Standalone output (next.config output:"standalone") cannot be served
    // by `next start`; run the bundled server like the Docker runner does.
    // Requires `npm run build && node scripts/prepare-standalone.mjs` first
    // (the test:e2e script chains both).
    command: "node .next/standalone/server.js",
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      PORT: String(PORT),
      DATABASE_URL:
        process.env.E2E_DATABASE_URL ?? "postgres://dong:dong_dev_local@127.0.0.1:5432/dong_e2e",
      APP_DATABASE_URL:
        process.env.E2E_APP_DATABASE_URL ??
        "postgres://dong_app:dong_app_local@127.0.0.1:5432/dong_e2e",
      APP_BASE_URL: BASE_URL,
      // Test-only secret for the throwaway E2E database/server instance.
      AUTH_SECRET: "e2e-only-secret-not-used-anywhere-else",
    },
  },
});
