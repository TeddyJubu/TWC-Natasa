// AGENTS.md is the index and the rules that hold across areas; each area's rules live in docs/agents/<area>.md and
// bind the same way (Captain's ruling, SYE-80). The file stays under 32,000 characters, the most an agent's tools read
// in one go, and the index names every area file, each present, with nothing in docs/agents/ left unnamed.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const agents = read("AGENTS.md");
const named = [...new Set([...agents.matchAll(/docs\/agents\/([a-z0-9-]+\.md)/g)].map((m) => m[1]!))];
const files = readdirSync(new URL("../../docs/agents/", import.meta.url)).filter((f) => f.endsWith(".md"));

describe("AGENTS.md and the area rules", () => {
  it("stays under 32,000 characters", () => {
    expect([...agents].length).toBeLessThan(32_000);
  });

  it("names every area file, and every file it names is there", () => {
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((f) => !files.includes(f))).toEqual([]);
    expect(files.filter((f) => !named.includes(f))).toEqual([]);
  });

  it("gives each area file a title and the line that says its rules bind", () => {
    for (const f of files) {
      const text = read(`docs/agents/${f}`);
      expect(text).toMatch(/^# \S/);
      expect(text).toContain("These rules bind every change in this area exactly as AGENTS.md's do");
      expect(text.match(/^- /gm)?.length ?? 0).toBeGreaterThan(0);
    }
  });
});
