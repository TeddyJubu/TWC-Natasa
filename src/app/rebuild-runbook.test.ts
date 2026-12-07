// docs/REBUILD.md is the order for rebuilding the server (audit O-11b). These keep it from going stale against what it
// points at: the tracked files, the secrets' places, the README sections it names and its own step numbers.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const runbook = readFileSync("docs/REBUILD.md", "utf8");
const readme = readFileSync("README.md", "utf8");
const headings = new Set([...readme.matchAll(/^#{2,4} (.+)$/gm)].map((m) => m[1].trim()));
const steps = [...runbook.matchAll(/^## (\d+)\. /gm)].map((m) => Number(m[1]));

describe("the rebuild runbook", () => {
  it("installs every tracked file from deploy/installed-files, and pastes every site block", () => {
    expect(runbook).toContain("grep -v '^#' deploy/installed-files | while read -r kind src dst; do");
    expect(runbook).toContain('  [ "$kind" = file ] || continue');
    expect(runbook).toContain('  install -D -m "$mode" "$src" "$dst"');
    const blocks = readFileSync("deploy/installed-files", "utf8").split("\n").filter((l) => l.startsWith("caddy ")).map((l) => l.split(/\s+/)[1]);
    expect(blocks).toHaveLength(3);
    for (const b of blocks) expect(runbook, b).toContain(b);
  });

  it("names a place and owner for every secret the server's layout lists", () => {
    const layout = readme.slice(readme.indexOf("Layout on the VPS:"), readme.indexOf("`twc-natasa.service` runs"));
    const secrets = [...layout.matchAll(/^(\/etc\/twc-natasa\/\S+)/gm)].map((m) => m[1]);
    expect(secrets.length).toBeGreaterThanOrEqual(4);
    for (const f of [...secrets, "/opt/cal/.env", "/opt/cal/.api-key", "/opt/cal/.owner-login"]) {
      expect(runbook, f).toContain(`\`${f}\``);
      // Its row in step 4's table gives an owner and a mode that no other user can read.
      const row = runbook.split("\n").find((line) => line.startsWith(`| \`${f}\``));
      expect(row, f).toMatch(/\| `root:(root|www-data|twc-eve)`, 6[04]0 \|$/);
    }
  });

  it("reads the toolchain from the repository's pins instead of writing versions down", () => {
    for (const pin of [".node-version", "eve/.node-version", "packageManager"]) expect(runbook).toContain(pin);
    expect(runbook).not.toMatch(/\b(22|24)\.\d+\.\d+\b|\b1\.3\.\d+\b/);
    for (const download of ["node-v$NODE-linux-x64.tar.xz", "node-v$EVE_NODE-linux-x64.tar.xz", "bun-v$BUN"]) expect(runbook).toContain(download);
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

  it("points only at parts of those sections that exist: README \"Backup\" → Install is the Backup section's Install", () => {
    const parts = [...runbook.matchAll(/README "([^"]+)"\s*→\s*(?:"([^"]+)"|([A-Z][a-z]+(?: [a-z]+)?))/g)].map((m) => [m[1], m[2] ?? m[3]]);
    expect(parts.length).toBeGreaterThanOrEqual(3);
    for (const [name, part] of parts) {
      const start = readme.search(new RegExp(`^#{2,4} ${name}( \\(|$)`, "m"));
      expect(start, name).toBeGreaterThanOrEqual(0);
      const body = readme.slice(readme.indexOf("\n", start) + 1);
      const end = body.search(/^#{2,3} /m);
      const section = end < 0 ? body : body.slice(0, end);
      expect(section, `${name} → ${part}`).toMatch(new RegExp(`^(\\*\\*)?${part}\\b`, "m"));
    }
  });
});
