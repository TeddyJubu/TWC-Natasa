import { defineConfig } from "vitest/config";

// The built-server suite (`bun run test:built`): it starts `node server.mjs` over dist/, so it needs `bun run build`
// first and is kept out of `bun run test` (vitest.config.ts), which runs before the build.
export default defineConfig({
  test: { include: ["test-built/**/*.test.ts"], testTimeout: 30_000, hookTimeout: 60_000 },
});
