import { defineConfig } from "vitest/config";

// The Cal contract (`bun run test:cal-contract`, cal-contract/): the app's Cal code against a sandbox Cal, nothing
// stubbed. Kept out of `bun run test`: it needs a running sandbox (README "Cal contract") and skips itself without one.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: { include: ["cal-contract/**/*.test.ts"], testTimeout: 60_000, hookTimeout: 60_000, sequence: { concurrent: false } },
});
