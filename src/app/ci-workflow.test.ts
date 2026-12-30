import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// main requires the check "typecheck, lint, test, build". A branch that got a push run beside its pull_request run had
// two runs of it; the concurrency group cancelled one, and a cancelled run of a required check blocks the merge.
const workflow = readFileSync(new URL("../../.github/workflows/check.yml", import.meta.url), "utf8");
const code = workflow
  .split("\n")
  .filter((line) => !line.trimStart().startsWith("#"))
  .join("\n");
const block = (key: string) => {
  const match = new RegExp(`^${key}:\\n((?:[ ]+.*\\n?)*)`, "m").exec(code);
  return match ? match[1] : null;
};

describe("CI workflow", () => {
  it("runs on pull requests, and on push only for main", () => {
    const on = block("on");
    expect(on).not.toBeNull();
    expect(on).toMatch(/^ {2}pull_request:\s*$/m);
    expect(on).toMatch(/^ {2}push:\n {4}branches: \[main\]\s*$/m);
    expect(on).not.toMatch(/branches-ignore|tags:|workflow_run|pull_request_target/);
  });

  it("gives each push to main its own group and each pull request one group", () => {
    const concurrency = block("concurrency");
    expect(concurrency).toContain("group: check-${{ github.event_name == 'push' && github.run_id || format('pr-{0}', github.event.pull_request.number) }}");
    expect(concurrency).toMatch(/cancel-in-progress: true/);
    expect(concurrency).not.toMatch(/head_ref|ref_name/);
  });

  it("typechecks Eve against its own lockfile's packages in a job of its own (audit A-55)", () => {
    const eve = code.slice(code.indexOf("\n  eve:\n"));
    expect(eve).toMatch(/^ {4}name: eve typecheck$/m);
    expect(eve).toContain("node-version-file: eve/.node-version");
    expect(eve).toMatch(/- run: bun install --frozen-lockfile\n {8}working-directory: eve\n/);
    expect(eve).toContain("- run: bun run typecheck:eve");
    const scripts = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).scripts;
    expect(scripts["typecheck:eve"]).toMatch(/tsc --noEmit -p eve\/tsconfig\.json$/);
  });

  it("reports bun audit for the app and Eve in a job that never fails the run (audit O-13c)", () => {
    const audit = code.slice(code.indexOf("\n  audit:\n"));
    expect(audit).toMatch(/^ {4}name: dependency audit$/m);
    expect(audit).toContain("for dir in . eve; do");
    expect(audit).toContain('(cd "$dir" && bun audit $recorded 2>&1) || true');
    expect(audit).toContain('recorded=""\n            [ "$dir" = . ] && recorded="--ignore=');
    expect(audit).toContain('tee -a "$GITHUB_STEP_SUMMARY"');
  });

  it("updates the app's, Eve's and the actions' dependencies once a month, each as one grouped pull request", () => {
    const dependabot = readFileSync(new URL("../../.github/dependabot.yml", import.meta.url), "utf8");
    const updates = dependabot.split("\n  - package-ecosystem: ").slice(1);
    expect(updates.map((u) => `${u.split("\n")[0]} ${/directory: (\S+)/.exec(u)?.[1]}`)).toEqual(["bun /", "bun /eve", "github-actions /"]);
    for (const u of updates) {
      expect(u).toMatch(/interval: monthly\n/);
      expect(u).toMatch(/groups:\n {6}\w+:\n {8}patterns: \["\*"\]/);
    }
  });

  it("holds the after-launch majors (SYE-43) and @ui-sdk back from the app's update, each above the version installed", () => {
    const dependabot = readFileSync(new URL("../../.github/dependabot.yml", import.meta.url), "utf8");
    const app = dependabot.split("\n  - package-ecosystem: ")[1];
    const ignored = [...app.matchAll(/- dependency-name: "([^"]+)"(?:\n {8}versions: \[">=([\d.]+)"\])?/g)].map(([, name, from]) => ({ name, from }));
    expect(ignored.map(({ name }) => name)).toEqual(["@ui-sdk/*", "@tanstack/react-table", "react-day-picker", "recharts", "jsdom", "@vitejs/plugin-react", "eslint", "@eslint/js", "eslint-plugin-react-hooks", "eslint-plugin-react-refresh", "globals", "typescript", "zustand", "@types/node"]);
    expect(ignored[0].from, "@ui-sdk is held at every version").toBeUndefined();
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
    const installed = (name: string) => pkg.dependencies[name] ?? pkg.devDependencies[name];
    const below = (version: string, from: string) => {
      const [a, b] = [version, from].map((v) => v.split(".").map(Number));
      const at = b.findIndex((n, i) => (a[i] ?? 0) !== n);
      return at !== -1 && (a[at] ?? 0) < b[at];
    };
    for (const { name, from } of ignored.slice(1)) {
      expect(from, name).toBeDefined();
      expect(below(installed(name), from!), `${name} ${installed(name)} is already at ${from}: take the line out`).toBe(true);
    }
  });

  it("runs the built suite after the build, and every browser spec in a job beside it, as in `bun run check` (audit O-16)", () => {
    const scripts = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).scripts;
    const app = /^ {2}app:\n((?: {4,}.*\n|\n)*)/m.exec(code)?.[1] ?? "";
    expect(app).toMatch(/^ {4}name: typecheck, lint, test, build$/m);
    expect(app).toMatch(/- run: bun run build\n {6}- run: bun run test:built\n/);
    const browser = /^ {2}browser:\n((?: {4,}.*\n|\n)*)/m.exec(code)?.[1] ?? "";
    const specs = [...browser.matchAll(/^ +specs: (.+)$/gm)].flatMap(([, list]) => list.split(" "));
    expect(specs.sort()).toEqual(scripts["test:browser"].replace("playwright test ", "").split(" ").sort());
    expect(browser).toMatch(/- run: bun run build\n {6}- run: bunx playwright test \$\{\{ matrix\.specs \}\}\n/);
    expect(browser).not.toMatch(/needs:|continue-on-error/);
    // The browser pass, since SYE-85 the member flows on the seeded demo community, the admin flows with Home, and since SYE-89 a
    // camera photo shrunk in the browser for the newsfeed, since SYE-98 the payment chain, and the forms pass: every
    // public and member form filled in and sent.
    expect(scripts["test:browser"]).toBe("playwright test e2e/browser-pass.spec.ts e2e/member-flows.spec.ts e2e/admin-flows.spec.ts e2e/admin-home.spec.ts e2e/automations.spec.ts e2e/feed-photo.spec.ts e2e/payments.spec.ts e2e/account-without-pin.spec.ts e2e/forms-pass.spec.ts e2e/messages-nav.spec.ts e2e/messages.spec.ts");
    expect(scripts.check).toMatch(/bun run test:built && bun run test:browser$/);
  });

  it("runs both shards of lint in a job beside the main one", () => {
    const lint = /^ {2}lint:\n((?: {4,}.*\n|\n)*)/m.exec(code)?.[1] ?? "";
    expect(lint).toContain("shard: [1, 2]\n");
    expect(lint).toContain("- run: bun run lint --shard=${{ matrix.shard }}/2\n");
    expect(lint).not.toMatch(/needs:|continue-on-error/);
  });

  it("runs every shard of the unit suite in a job beside the main one", () => {
    const unit = /^ {2}unit:\n((?: {4,}.*\n|\n)*)/m.exec(code)?.[1] ?? "";
    expect(unit).toContain("shard: [1, 2, 3]\n");
    expect(unit).toContain("- run: bun run test --shard=${{ matrix.shard }}/3\n");
    expect(unit).not.toMatch(/needs:|continue-on-error/);
  });

  it("runs the unit suite on a slow server in a job beside the required one (SYE-92)", () => {
    const slow = /^ {2}slow:\n((?: {4,}.*\n|\n)*)/m.exec(code)?.[1] ?? "";
    expect(slow).toMatch(/^ {4}name: tests on a slow server \(\$\{\{ matrix\.shard \}\}\/4\)$/m);
    expect(slow).toContain("node-version-file: .node-version");
    expect(slow).toMatch(/- run: bun install --frozen-lockfile\n {6}- run: bun run test:slow --shard=\$\{\{ matrix\.shard \}\}\/4\n/);
    expect(slow).toContain("shard: [1, 2, 3, 4]\n");
    expect(slow).not.toMatch(/needs:/);
    const scripts = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).scripts;
    expect(scripts["test:slow"]).toMatch(/^TWC_SLOW_FNS=\d+ vitest run$/);
  });

  it("keeps the required job's name", () => {
    expect(code).toMatch(/^ {4}name: typecheck, lint, test, build$/m);
  });
});
