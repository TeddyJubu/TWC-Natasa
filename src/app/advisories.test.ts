// Packages the server loads that had an open advisory (SYE-40, from the O-13c audit report), each at its patched
// version or newer in every copy the lockfile installs.
//
// @teddyjubu/cal-agent-tools pins @modelcontextprotocol/sdk 1.26.0 exactly, and the openui packages take it as a peer,
// so `overrides` in package.json raises the one shared copy to 1.32.2. That copy's own ranges then take the patched
// @hono/node-server and cross-spawn. The nested zod 3 copies have their own test, src/app/zod.test.ts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const PATCHED: Record<string, { floor: string; advisories: string }> = {
  "@modelcontextprotocol/sdk": { floor: "1.32.0", advisories: "GHSA-46jr-4wx8-v453, GHSA-f897-62hf-6gxq, GHSA-22jm-h49p-29qw, GHSA-rvq5-wwqv-78pq, GHSA-6prh-2h8m-c8cw, GHSA-6qxp-vccf-f47h" },
  "@hono/node-server": { floor: "2.1.3", advisories: "GHSA-rmxm-3fg6-px4f" },
  "cross-spawn": { floor: "7.1.1", advisories: "GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f" },
};

/** Every copy of `name` the lockfile installs: the shared one and each nested under a library. */
export function copies(lockfile: string, name: string): string[] {
  const escaped = name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  return [...lockfile.matchAll(new RegExp(`^ {4}"(?:[^"]+/)?${escaped}": \\["${escaped}@([^"]+)"`, "gm"))].map(([, version]) => version);
}

/** True when a plain `x.y.z` version is at or above `floor`. */
export function atLeast(version: string, floor: string): boolean {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return false;
  const [a, b] = [version, floor].map((v) => v.split(".").map(Number));
  const at = a.findIndex((n, i) => n !== b[i]);
  return at === -1 || a[at] > b[at];
}

describe("copies", () => {
  it("finds the shared copy and the nested ones, and nothing that only starts with the name", () => {
    const lockfile = ['    "cross-spawn": ["cross-spawn@7.1.2", "", {}, "sha512-a"],', '    "eslint/cross-spawn": ["cross-spawn@7.0.6", "", {}, "sha512-b"],', '    "cross-spawn-async": ["cross-spawn-async@2.2.5", "", {}, "sha512-c"],'].join("\n");
    expect(copies(lockfile, "cross-spawn")).toEqual(["7.1.2", "7.0.6"]);
  });
});

describe("the install's runtime packages", () => {
  const lockfile = readFileSync("bun.lock", "utf8");
  it.each(Object.entries(PATCHED))("has every copy of %s at its patched version", (name, { floor, advisories }) => {
    const found = copies(lockfile, name);
    expect(found.length, name).toBeGreaterThan(0);
    expect(found.filter((version) => !atLeast(version, floor)), `${name} below ${floor} (${advisories})`).toEqual([]);
  });
});
