// The deploy's gate runs `bun run typecheck` inside twc-natasa-deploy.service, whose drop-in caps its memory. On
// 2026-12-06 the app's tsc run kept about 1.0 GiB live and died at the old 1 GiB heap on the server (README "Gate
// memory"). These hold the heap above that with room to grow, and the unit's budget above the heap.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUDGET_MB, GROUPS, HEAP_MB, readTrace, shard } from "../../scripts/lint";

const MiB = 1024 ** 2;
const scripts: Record<string, string> = JSON.parse(readFileSync("package.json", "utf8")).scripts;
const typecheck = scripts.typecheck;
const dropIn = readFileSync("deploy/twc-natasa/twc-natasa-deploy.service.d/90-vps-budget.conf", "utf8");
/** systemd's sizes: a plain number is bytes, K/M/G/T are powers of 1024. */
const bytes = (key: string) => {
  const m = new RegExp(`^${key}=(\\d+)([KMGT]?)$`, "m").exec(dropIn);
  expect(m, key).not.toBeNull();
  return Number(m![1]) * 1024 ** " KMGT".indexOf(m![2] || " ");
};
const runs = typecheck.split("&&").map((run) => run.trim());

describe("the gate's typecheck fits its unit's memory", () => {
  it("runs each tsc with an explicit heap of at least 2 GiB, one after the other", () => {
    expect(runs.map((run) => run.split(" -p ")[1])).toEqual(["tsconfig.json", "tsconfig.eve.json", "tsconfig.scripts.json"]);
    for (const run of runs) {
      expect(run).toMatch(/^node --max-old-space-size=\d+ node_modules\/typescript\/bin\/tsc --noEmit -p tsconfig(\.eve|\.scripts)?\.json$/);
      expect(Number(/--max-old-space-size=(\d+)/.exec(run)![1]), run).toBeGreaterThanOrEqual(2048);
    }
    expect(typecheck).not.toMatch(/(^|[^&])&([^&]|$)|\bconcurrently\b|run-p\b/);
  });

  it("runs lint, type-aware since O-13b, through scripts/lint.ts: one process per group, each with the same explicit heap, failing on a warning", () => {
    expect(scripts.lint).toBe("node --experimental-strip-types scripts/lint.ts");
    expect(HEAP_MB).toBeGreaterThanOrEqual(2048);
    // The budget leaves a quarter of the heap free: a group that grows past it fails CI well before it runs out.
    expect(BUDGET_MB).toBeLessThanOrEqual(HEAP_MB * 3 / 4);
  });

  it("lints all of `.` across its groups, each file in one group only", () => {
    const own = GROUPS.slice(0, -1).flatMap(({ args }) => args.filter((arg, i) => !arg.startsWith("--") && args[i - 1] !== "--ignore-pattern"));
    expect(new Set(own).size).toBe(own.length);
    const ignoredBy = (args: string[]) => args.filter((_, i) => args[i - 1] === "--ignore-pattern");
    // Each "the rest of" group names its directory and leaves out exactly the groups before it inside that directory (a
    // directory, or the same file glob).
    for (const [i, { args }] of GROUPS.entries()) {
      const [root] = args;
      const inside = GROUPS.slice(0, i).flatMap((g) => g.args.filter((a, j) => !a.startsWith("--") && g.args[j - 1] !== "--ignore-pattern"))
        .filter((dir) => root === "." || dir.startsWith(`${root}/`));
      const covered = inside.filter((dir) => !inside.some((outer) => outer !== dir && dir.startsWith(`${outer}/`)));
      if (ignoredBy(args).length) expect(ignoredBy(args).sort(), args.join(" ")).toEqual(covered.map((own) => (/\.tsx?$/.test(own) ? own : `${own}/**`)).sort());
    }
    expect(GROUPS.at(-1)!.args[0]).toBe(".");
  });

  it("takes every group once across the shards, all of them without one, and refuses a shard it can't read", () => {
    expect(shard()).toEqual(GROUPS);
    const names = [...shard("--shard=1/2"), ...shard("--shard=2/2")].map(({ name }) => name);
    expect(names.sort()).toEqual(GROUPS.map(({ name }) => name).sort());
    for (const bad of ["--shard=0/2", "--shard=3/2", "--shard=1", "--shard=1/99", "src"]) expect(() => shard(bad), bad).toThrow("--shard=");
  });

  it("reads the heap a full collection left live from V8's trace, and drops the trace from the output", () => {
    const out = [
      "[123:0x7f8a]    40 ms: Scavenge 30.1 (40.2) -> 28.0 (44.2) MB, pooled: 0 MB, 1.2 / 0.0 ms  (average mu = 1.000) allocation failure;",
      "[123:0x7f8a]  9001 ms: Mark-Compact 1500.4 (1600.1) -> 1100.6 (1650.0) MB, pooled: 0 MB, 800.1 / 0.0 ms  (average mu = 0.3) allocation failure;",
      "/repo/src/a.ts",
      "  1:1  error  Promises must be awaited  @typescript-eslint/no-floating-promises",
      "[123:0x7f8a] 12000 ms: Mark-Compact (reduce) 1200.0 (1300.0) -> 900.2 (1250.0) MB, pooled: 0 MB",
    ].join("\n");
    expect(readTrace(out)).toEqual({ liveMb: 1101, output: "/repo/src/a.ts\n  1:1  error  Promises must be awaited  @typescript-eslint/no-floating-promises" });
  });

  it("gives the deploy unit room for the largest heap and node's own memory beside it", () => {
    const heap = Math.max(HEAP_MB, ...runs.map((run) => Number(/--max-old-space-size=(\d+)/.exec(run)![1]))) * MiB;
    expect(bytes("MemoryHigh")).toBeGreaterThanOrEqual(heap + 512 * MiB);
    expect(bytes("MemoryMax")).toBeGreaterThanOrEqual(bytes("MemoryHigh") + 256 * MiB);
  });
});
