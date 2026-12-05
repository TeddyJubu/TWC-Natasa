// The toolchain is pinned in the repository (README "Toolchain"): CI installs it and the deploy refuses a server that differs.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(file, "utf8");
const pkg = JSON.parse(read("package.json"));
const eve = JSON.parse(read("eve/package.json"));
const ci = read(".github/workflows/check.yml");
const exact = /^\d+\.\d+\.\d+$/;

describe("toolchain", () => {
  it("pins the app's Node exactly, in .node-version and in package.json's engines", () => {
    const node = read(".node-version").trim();
    expect(node).toMatch(exact);
    expect(pkg.engines.node).toBe(node);
  });

  it("pins bun exactly as package.json's packageManager, the version CI installs", () => {
    const [, bun] = /^bun@(\d+\.\d+\.\d+)$/.exec(pkg.packageManager) ?? [];
    expect(bun).toMatch(exact);
    expect(ci).toContain(`bun-version: ${bun}\n`);
  });

  it("has CI install Node from .node-version, before bun runs anything", () => {
    expect(ci).toMatch(/uses: actions\/setup-node@[0-9a-f]{40} #/);
    expect(ci).toContain("node-version-file: .node-version");
    expect(ci.indexOf("actions/setup-node@")).toBeLessThan(ci.indexOf("bun install"));
  });

  it("pins Eve's own Node exactly, in eve/.node-version and in its engines", () => {
    const node = read("eve/.node-version").trim();
    expect(node).toMatch(exact);
    expect(node.split(".")[0]).toBe("24");
    expect(eve.engines.node).toBe(node);
  });
});
