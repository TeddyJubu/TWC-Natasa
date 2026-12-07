// The deploy's gate runs `bun run typecheck` inside twc-natasa-deploy.service, whose drop-in caps its memory. On
// 2026-12-06 the app's tsc run kept about 1.0 GiB live and died at the old 1 GiB heap on the server (README "Gate
// memory"). These hold the heap above that with room to grow, and the unit's budget above the heap.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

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

  it("runs lint, type-aware since O-13b, with the same explicit heap, failing on a warning", () => {
    expect(scripts.lint).toMatch(/^node --max-old-space-size=2048 node_modules\/eslint\/bin\/eslint\.js --max-warnings=0 \.$/);
  });

  it("gives the deploy unit room for the largest heap and node's own memory beside it", () => {
    const heap = Math.max(...runs.map((run) => Number(/--max-old-space-size=(\d+)/.exec(run)![1]))) * MiB;
    expect(bytes("MemoryHigh")).toBeGreaterThanOrEqual(heap + 512 * MiB);
    expect(bytes("MemoryMax")).toBeGreaterThanOrEqual(bytes("MemoryHigh") + 256 * MiB);
  });
});
