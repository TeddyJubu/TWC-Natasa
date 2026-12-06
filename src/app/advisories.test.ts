// Every package an advisory named (SYE-40, from the O-13c audit report), each at its patched version or newer in every
// copy the lockfile installs, and the advisories recorded as not reaching the server, which the CI report leaves out.
//
// @teddyjubu/cal-agent-tools pins @modelcontextprotocol/sdk 1.26.0 exactly, and the openui packages take it as a peer,
// so `overrides` in package.json raises the one shared copy to 1.32.2. That copy's own ranges then take the patched
// @hono/node-server and cross-spawn. The rest are build and test tooling, updated inside their ranges. A package
// patched in more than one major line lists a floor per line. The nested zod 3 copies have their own test,
// src/app/zod.test.ts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const PATCHED: Record<string, { floors: string[]; advisories: string }> = {
  "@modelcontextprotocol/sdk": { floors: ["1.32.0"], advisories: "GHSA-46jr-4wx8-v453, GHSA-f897-62hf-6gxq, GHSA-22jm-h49p-29qw, GHSA-rvq5-wwqv-78pq, GHSA-6prh-2h8m-c8cw, GHSA-6qxp-vccf-f47h" },
  "@hono/node-server": { floors: ["2.1.3"], advisories: "GHSA-rmxm-3fg6-px4f" },
  "cross-spawn": { floors: ["7.1.1"], advisories: "GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f" },
  ws: { floors: ["8.23.0"], advisories: "GHSA-96hv-2xvq-fx4p, GHSA-37g9-w4hg-h9qr" },
  "js-yaml": { floors: ["4.3.2"], advisories: "GHSA-52cp-r559-cp3m, GHSA-5p4m-2wfm-xmqj, GHSA-2883-xcg3-v3hh" },
  browserslist: { floors: ["4.28.7"], advisories: "GHSA-c83g-rgw3-j3cx, GHSA-73wf-gq98-2v4g" },
  "baseline-browser-mapping": { floors: ["2.11.0"], advisories: "GHSA-w5vr-8v7q-w6rv" },
  "brace-expansion": { floors: ["1.1.18", "5.0.11"], advisories: "GHSA-mh99-v99m-4gvg, GHSA-rgw5-rvv9-x895, GHSA-3jxr-9vmj-r5cp, GHSA-qhr7-859c-m2p7" },
};

/** The advisories recorded as not reaching the server, each with its reason as the README words it. */
const RECORDED: Record<string, string> = {
  "GHSA-mrhx-c7xc-m3w5": "GHSA-mrhx-c7xc-m3w5 (zod), for the two nested zod 3 copies that `src/app/zod.test.ts` lists, with the shared copy held at the patched pin there",
  "GHSA-67mh-4wv8-2f99": "GHSA-67mh-4wv8-2f99 (esbuild's dev server), for the 0.18 and 0.25 copies under `drizzle-kit`, an optional peer of Better Auth that nothing here runs",
  "GHSA-g3hv-75wg-m249": "GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4 (minimatch), for the 10.x copy typescript-eslint's parser keeps, which only matches this repository's own globs at lint time",
  "GHSA-c859-jr93-m5j4": "GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4 (minimatch), for the 10.x copy typescript-eslint's parser keeps, which only matches this repository's own globs at lint time",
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

/** True when `version` is at or above the floor of its own major line, or above every line's floor. */
export function patched(version: string, floors: string[]): boolean {
  const own = floors.find((floor) => floor.split(".")[0] === version.split(".")[0]);
  return own ? atLeast(version, own) : floors.every((floor) => atLeast(version, floor));
}

describe("patched", () => {
  it.each(["1.1.22", "5.0.11", "5.1.2", "6.0.0"])("passes brace-expansion %s", (version) => expect(patched(version, ["1.1.18", "5.0.11"])).toBe(true));
  it.each(["1.1.15", "5.0.6", "3.0.0", "2.0.1"])("refuses brace-expansion %s", (version) => expect(patched(version, ["1.1.18", "5.0.11"])).toBe(false));
});

describe("copies", () => {
  it("finds the shared copy and the nested ones, and nothing that only starts with the name", () => {
    const lockfile = ['    "cross-spawn": ["cross-spawn@7.1.2", "", {}, "sha512-a"],', '    "eslint/cross-spawn": ["cross-spawn@7.0.6", "", {}, "sha512-b"],', '    "cross-spawn-async": ["cross-spawn-async@2.2.5", "", {}, "sha512-c"],'].join("\n");
    expect(copies(lockfile, "cross-spawn")).toEqual(["7.1.2", "7.0.6"]);
  });
});

describe("the install's packages", () => {
  const lockfile = readFileSync("bun.lock", "utf8");
  it.each(Object.entries(PATCHED))("has every copy of %s at its patched version", (name, { floors, advisories }) => {
    const found = copies(lockfile, name);
    expect(found.length, name).toBeGreaterThan(0);
    expect(found.filter((version) => !patched(version, floors)), `${name} below ${floors.join(" / ")} (${advisories})`).toEqual([]);
  });
});

describe("the advisories recorded as not reaching the server", () => {
  it("are exactly the ones the CI report leaves out", () => {
    const workflow = readFileSync(".github/workflows/check.yml", "utf8");
    const ignored = [...workflow.matchAll(/--ignore=(GHSA-[\w-]+)/g)].map(([, id]) => id);
    expect(ignored.sort()).toEqual(Object.keys(RECORDED).sort());
  });

  it("each have their reason in the README", () => {
    const readme = readFileSync("README.md", "utf8").replace(/\s+/g, " ");
    for (const [id, reason] of Object.entries(RECORDED)) expect(readme, id).toContain(reason);
  });
});
