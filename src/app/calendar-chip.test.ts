// The month grid's event chip (audit A-45): its rule in twc-public.css. The rule was deleted once with the shared
// pieces (commit 0704b8b) while the grid still used it, and the chips became wrapped body text; nothing noticed,
// because no test read it. A computed-style check of the same chip joins the browser pass (O-16).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(`${process.cwd()}/src/app/twc-public.css`, "utf8");
/** The declarations of the one rule whose selector is exactly \`selector\`. */
function declarations(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
  const rules = [...css.matchAll(new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`, "g"))];
  expect(rules, selector).toHaveLength(1);
  return Object.fromEntries(rules[0]![1]!.split(";").map((d) => d.trim()).filter(Boolean).map((d) => {
    const at = d.indexOf(":");
    return [d.slice(0, at).trim(), d.slice(at + 1).trim()];
  }));
}

describe("the month grid's event chip (.twc-cal .twc-e)", () => {
  const chip = declarations(".twc-cal .twc-e");

  it("is one line, its title cut with an ellipsis, so two chips and a \"more\" fit a day of the canvas's height", () => {
    expect(chip).toMatchObject({ display: "flex", overflow: "hidden", "line-height": "16px" });
    expect(declarations(".twc-cal .twc-e__title")).toMatchObject({ "min-width": "0", overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" });
    // The cell's padding, its number and the gap under it, two 22px chips 4px apart, and "+N more": inside 100px.
    expect(declarations(".twc-cal td")).toMatchObject({ height: "101px", padding: "6px 6px 2px" });
    expect(8 + 26 + 2 * 22 + 4 + 3 + 14).toBeLessThanOrEqual(100);
  });

  it("splits a stone chip fairly: the name stays in view and never takes more than half, so the title always keeps half", () => {
    expect(declarations(".twc-cal .twc-e__kind")).toMatchObject({ flex: "none", "max-width": "50%", overflow: "hidden", "text-overflow": "ellipsis" });
  });

  it("is set small and bold, with room around the words for its colour", () => {
    expect(chip["font-size"]).toBe("11px");
    expect(chip["font-weight"]).toBe("600");
    expect(chip.padding).toBe("3px 6px");
  });

  it("takes its colour from the category, not from a background of its own", () => {
    expect(chip.background).toBeUndefined();
    expect(chip["background-color"]).toBeUndefined();
  });
});
