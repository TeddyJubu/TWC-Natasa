// docs/REBUILD.md is the order for rebuilding the server (audit O-11b). These keep it from going stale against what it
// points at: the tracked files, the secrets' places, the README sections it names and its own step numbers.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const runbook = readFileSync("docs/REBUILD.md", "utf8");
const readme = readFileSync("README.md", "utf8");
const headings = new Set([...readme.matchAll(/^#{2,4} (.+)$/gm)].map((m) => m[1].trim()));
const steps = [...runbook.matchAll(/^## (\d+)\. /gm)].map((m) => Number(m[1]));

describe("the rebuild runbook", () => {
  it("installs every tracked file from deploy/installed-files, and pastes both site blocks", () => {
    expect(runbook).toContain("grep -v '^#' deploy/installed-files | while read -r kind src dst; do");
    const blocks = readFileSync("deploy/installed-files", "utf8").split("\n").filter((l) => l.startsWith("caddy ")).map((l) => l.split(/\s+/)[1]);
    expect(blocks).toHaveLength(2);
    for (const b of blocks) expect(runbook, b).toContain(b);
  });

  it("names a place and owner for every secret the server's layout lists", () => {
    const layout = readme.slice(readme.indexOf("Layout on the VPS:"), readme.indexOf("`twc-natasa.service` runs"));
    const secrets = [...layout.matchAll(/^(\/etc\/twc-natasa\/\S+)/gm)].map((m) => m[1]);
    expect(secrets.length).toBeGreaterThanOrEqual(4);
    for (const f of [...secrets, "/opt/cal/.env", "/opt/cal/.api-key", "/opt/cal/.owner-login"]) expect(runbook, f).toContain(`\`${f}\``);
  });

  it("reads the toolchain from the repository's pins instead of writing versions down", () => {
    for (const pin of [".node-version", "eve/.node-version", "packageManager"]) expect(runbook).toContain(pin);
    expect(runbook).not.toMatch(/\b(22|24)\.\d+\.\d+\b|\b1\.3\.\d+\b/);
  });

  it("numbers its steps 1 to n, and every step it refers to exists", () => {
    expect(steps).toEqual(steps.map((_, i) => i + 1));
    // Its own steps: "step 7", "steps 7 and 12" on a line that names no README section (whose steps are the README's).
    const refs = runbook.split("\n").filter((line) => !line.includes("README")).flatMap((line) => [...line.matchAll(/\bsteps? (\d+)(?: (?:and|to) (\d+))?/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean));
    expect(refs.length).toBeGreaterThan(3);
    for (const n of refs) expect(steps, `step ${n}`).toContain(Number(n));
  });

  it("points only at README sections that exist", () => {
    const named = [...runbook.matchAll(/README "([^"]+)"/g)].map((m) => m[1]);
    expect(named.length).toBeGreaterThan(5);
    for (const name of named) expect([...headings].some((h) => h === name || h.startsWith(`${name} (`)), name).toBe(true);
  });
});
