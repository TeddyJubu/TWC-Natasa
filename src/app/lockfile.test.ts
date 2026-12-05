// Every package is downloaded from the public npm registry. A lockfile entry is
// `"name": ["name@version", "<tarball URL>", {…}, "sha512-…"]`, and the URL is empty for the default registry; a URL
// there is where CI and the server fetch that package from, whatever their own settings say. The lockfile once
// named a previous host's package cache for 107 of them (audit A-58).
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ENTRY = /^ {4}"[^"]+": \["([^"]+)", "([^"]*)"/;

/** The packages a text lockfile fetches from anywhere but the default registry, as `name@version from <source>`. */
export function otherSources(lockfile: string): string[] {
  return lockfile.split("\n").flatMap((line) => {
    const entry = ENTRY.exec(line);
    return entry && entry[2] !== "" ? [`${entry[1]} from ${entry[2]}`] : [];
  });
}

const count = (lockfile: string) => lockfile.split("\n").filter((line) => ENTRY.test(line)).length;

describe("otherSources", () => {
  const entry = (source: string) => `    "left-pad": ["left-pad@1.3.0", "${source}", {}, "sha512-x"],`;

  it("passes an entry from the default registry", () => expect(otherSources(entry(""))).toEqual([]));

  it("names an entry that carries its own tarball address", () => {
    const source = "https://cache.example/npm/left-pad/-/left-pad-1.3.0.tgz";
    expect(otherSources(entry(source))).toEqual([`left-pad@1.3.0 from ${source}`]);
  });
});

describe.each(["bun.lock", "eve/bun.lock"])("%s", (path) => {
  const lockfile = readFileSync(path, "utf8");

  it("fetches every package from the default registry", () => {
    expect(count(lockfile)).toBeGreaterThan(0);
    expect(otherSources(lockfile)).toEqual([]);
  });

  it("names no host at all", () => expect(lockfile).not.toContain("://"));
});

describe("the default registry", () => {
  it("is not pointed elsewhere by a tracked install setting", () => {
    for (const path of ["bunfig.toml", "eve/bunfig.toml", ".npmrc", "eve/.npmrc"]) {
      if (existsSync(path)) expect(readFileSync(path, "utf8"), path).not.toMatch(/registry/i);
    }
  });
});
