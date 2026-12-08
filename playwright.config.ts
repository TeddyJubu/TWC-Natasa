// The Cal happy path (e2e/cal.spec.ts), run by hand against a deployed site, the early-click check
// (e2e/early-click.spec.ts), against the build or a deployment, and the browser pass (e2e/browser-pass.spec.ts, `bun run
// test:browser`), against the build. It uses the installed Chrome, or the Chromium at CHROMIUM_PATH when that is set (as
// scripts/live-check.ts does), for a machine without Google Chrome.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  retries: 0,
  workers: 1,
  reporter: "line",
  outputDir: process.env.E2E_OUTPUT ?? "test-results",
  use: {
    baseURL: process.env.E2E_BASE_URL,
    ...(process.env.CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.CHROMIUM_PATH } } : { channel: "chrome" }),
    headless: true, timezoneId: "America/New_York", locale: "en-US",
  },
});
