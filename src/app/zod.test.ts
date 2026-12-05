// Every zod copy that parses a request body is at a patched version (audit A-60). Every zod below 4.6.6 can be
// made to run out of memory by an oversized array (GHSA-mrhx-c7xc-m3w5), and there is no patched 3.x.
//
// The app pins zod exactly, and the libraries that ask for a 4.x range (Better Auth, TanStack's plugins, the MCP
// SDK) share that one copy as long as the pin is inside their range; they used to bring their own 4.6.5.
//
// Two libraries were written for zod 3 and keep a nested 3.25.76: @teddyjubu/cal-agent-tools (pins it exactly; it
// parses the server's own CAL_ACCOUNTS setting and Cal's answers, never a visitor's request) and @ag-ui/core (the
// admin chat's event shapes). They are the only exceptions, listed below. An override that forces them onto zod 4
// was tried and refused: bun's overrides apply to every library, and @ag-ui/core's types are written against
// zod 3, so its `Message` type became `unknown` and the chat stopped compiling. Each goes away when its library
// is released on zod 4.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const PATCHED = "4.6.6";
const WRITTEN_FOR_ZOD_3 = ["@ag-ui/core/zod", "@teddyjubu/cal-agent-tools/zod"];
const pkg = JSON.parse(readFileSync("package.json", "utf8"));

type Copy = { holder: string; version: string };

/** Every zod the lockfile installs and who holds it (`zod` is the shared root copy, `<library>/zod` a nested one). */
export function zodCopies(lockfile: string): Copy[] {
  return [...lockfile.matchAll(/^ {4}"((?:[^"]+\/)?zod)": \["zod@([^"]+)"/gm)].map(([, holder, version]) => ({ holder, version }));
}

const parts = (version: string) => version.split(".").map(Number);
/** True when a plain `x.y.z` version is at or above `floor`. */
export function atLeast(version: string, floor: string): boolean {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return false;
  const [a, b] = [parts(version), parts(floor)];
  const at = a.findIndex((n, i) => n !== b[i]);
  return at === -1 || a[at] > b[at];
}

describe("atLeast", () => {
  it.each(["4.6.6", "4.6.7", "4.10.0", "5.0.0"])("passes %s", (version) => expect(atLeast(version, PATCHED)).toBe(true));
  it.each(["4.6.5", "4.4.3", "3.25.76", "4.7.0-beta.1", ""])("refuses %s", (version) => expect(atLeast(version, PATCHED)).toBe(false));
});

describe("zodCopies", () => {
  it("lists the root copy and each nested one, and nothing that only has zod in its name", () => {
    const lockfile = ['    "zod": ["zod@4.4.3", "", {}, "sha512-a"],', "", '    "better-auth/zod": ["zod@4.6.5", "", {}, "sha512-b"],', '    "zod-to-json-schema": ["zod-to-json-schema@3.25.2", "", {}, "sha512-c"],'].join("\n");
    expect(zodCopies(lockfile)).toEqual([{ holder: "zod", version: "4.4.3" }, { holder: "better-auth/zod", version: "4.6.5" }]);
  });
});

describe("the install's zod", () => {
  const copies = zodCopies(readFileSync("bun.lock", "utf8"));
  const unpatched = copies.filter((copy) => !atLeast(copy.version, PATCHED)).map((copy) => copy.holder);

  it(`has its shared copy at the app's own pin, ${PATCHED} or newer`, () => {
    expect(copies.find((copy) => copy.holder === "zod")?.version).toBe(pkg.dependencies.zod);
    expect(atLeast(pkg.dependencies.zod, PATCHED)).toBe(true);
  });

  it("has an older copy only under the two libraries written for zod 3", () => {
    expect(unpatched.filter((holder) => !WRITTEN_FOR_ZOD_3.includes(holder))).toEqual([]);
  });

  it("drops an exception from this list once its library no longer brings an old copy", () => {
    expect(WRITTEN_FOR_ZOD_3.filter((holder) => !unpatched.includes(holder))).toEqual([]);
  });

  it("has no nested copy besides those: every library on a 4.x range shares the patched one", () => {
    expect(copies.map((copy) => copy.holder).filter((holder) => holder !== "zod" && !WRITTEN_FOR_ZOD_3.includes(holder))).toEqual([]);
  });
});
