import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

const designSystemBarrel = {
  group: ["@/design-system", "@/design-system/**", "**/design-system/**"],
  message: "Do not deep-import design-system internals; import from '@/index' (the barrel). Non-API assets belong outside src/design-system.",
};
const overlaysFromUi = {
  group: ["dialog", "alert-dialog", "drawer", "popover", "menu"].map((part) => `@ui-sdk/react/${part}`),
  message: "Use Dialog, ConfirmDialog, Drawer, Popover or Menu from '@/ui' (docs/agents/components.md): one look and one way to open and close.",
};

export default tseslint.config(
  {
    // Generated files are never hand-edited, so they aren't linted: TanStack Router's routeTree.gen.ts.
    ignores: ["dist", ".output", ".nitro", ".tanstack", "data", ".migration", "src/routeTree.gen.ts", "eve/.eve", "eve/.output"],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true, allowExportNames: ["buttonVariants"] },
      ],
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  // The three promise rules need type information: each file is read through the TypeScript program that checks it, the
  // three tsc projects `bun run typecheck` checks. Not eve/: the app's gate and CI job never install its packages, so its SDK calls would
  // read as untyped and the rules would pass them by; Eve is checked by its own `typecheck:eve` job.
  {
    files: ["**/*.{ts,tsx}"],
    ignores: ["eve/**"],
    languageOptions: {
      parserOptions: {
        project: ["./tsconfig.json", "./tsconfig.eve.json", "./tsconfig.scripts.json"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      // React drops an event handler's return value, so an async handler is no misuse; a promise left floating inside
      // one is still caught by no-floating-promises.
      "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: { attributes: false } }],
      "@typescript-eslint/await-thenable": "error",
    },
  },
  // OpenUI's defineComponent takes each React component as a `component` property, which this rule can't recognise.
  {
    files: ["src/features/eve/genui/**/*.{ts,tsx}"],
    rules: { "react-hooks/rules-of-hooks": "off", "react-refresh/only-export-components": "off" },
  },
  // A specimen file's default export is its entry; its small demos stay beside it.
  {
    files: ["src/showcase/library/*.tsx"],
    rules: { "react-refresh/only-export-components": "off" },
  },
  // Boundary (a): design-system source may only import from itself (attach copies only that subtree).
  {
    files: ["src/design-system/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/*", "@/**"],
              message:
                "src/design-system must not use the '@/' alias: attach copies only that subtree, so use relative imports inside src/design-system.",
            },
            {
              group: ["../../*", "../../**"],
              message:
                "src/design-system must not import outside itself: attach copies only that subtree.",
            },
            {
              group: ["better-auth", "better-auth/*", "@tanstack/*"],
              message:
                "The design system must not know about the backend or router (Better Auth/TanStack): attach copies only that subtree. Pass data and callbacks via props.",
            },
          ],
        },
      ],
    },
  },
  // Boundary (b): everything else in src/ consumes the design system only via the barrel (@/index).
  // Globs are disjoint from (a) so no-restricted-imports is never overwritten.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/design-system/**", "src/index.ts"],
    rules: { "no-restricted-imports": ["error", { patterns: [designSystemBarrel, overlaysFromUi] }] },
  },
  // The library itself draws them, and confirm.ts opens the shell's one ConfirmHost from anywhere.
  {
    files: ["src/ui/**/*.{ts,tsx}", "src/app/layout/confirm.ts"],
    rules: { "no-restricted-imports": ["error", { patterns: [designSystemBarrel] }] },
  },
);
