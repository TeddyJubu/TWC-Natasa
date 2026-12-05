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

  it("is one line, cut with an ellipsis, so two chips and a \"more\" fit a day", () => {
    expect(chip).toMatchObject({ display: "block", overflow: "hidden", "white-space": "nowrap", "text-overflow": "ellipsis" });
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
