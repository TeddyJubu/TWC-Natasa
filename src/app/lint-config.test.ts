// Lint reads types (audit O-13b, A-55): an unhandled promise in the app, Eve or a script fails the gate, as E's trial of
// these rules found six in client code. Running them takes a whole type-checked program, so `bun run lint` is their
// proof; this holds the configuration that makes it run them.
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint();
const PROMISE_RULES = ["@typescript-eslint/no-floating-promises", "@typescript-eslint/no-misused-promises", "@typescript-eslint/await-thenable"];

// The first call loads ESLint's whole configuration, typescript-eslint included: seconds on a busy machine.
describe("lint's promise rules", { timeout: 30_000 }, () => {
  it.each(["src/routes/auth.tsx", "src/server/db.ts", "src/features/eve/genui/components/button.tsx", "scripts/seed-manifest.ts", "eve/agent/instructions/openui.ts"])(
    "are errors with type information for %s",
    async (file) => {
      const config = await eslint.calculateConfigForFile(file);
      for (const rule of PROMISE_RULES) expect([config.rules[rule]].flat()[0], rule).toBe(2);
      expect(config.languageOptions.parserOptions.project).toEqual(expect.arrayContaining(["./tsconfig.json"]));
    },
  );
});
