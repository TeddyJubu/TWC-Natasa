// The sticky header's height (audit A-46): one set of variables in twc.css that the header, AirShell's top bar, the
// bars and offsets under them and the page's scroll-padding all read, so none of them can drift from the header again.
// Before, /join's progress bar sat at 115px under a 60px compact header (a 55px strip of the form scrolled between
// them), and /account's sections landed 16px from the top, under its 115px header.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(`${process.cwd()}/src/app/${file}`, "utf8");
const twc = read("twc.css"), app = read("twc-app.css"), forms = read("twc-forms.css"), sections = read("twc-sections.css"), library = read("../ui/section.css");
const all = [twc, app, forms, sections, library].join("\n");

/** The declarations of the first rule whose selector is exactly `selector` (the base rule, before any media query). */
function rule(css: string, selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
  const found = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(new RegExp(`(?:^|[\\n{}])\\s*${escaped} \\{([^}]*)\\}`, "g"))];
  expect(found.length, selector).toBeGreaterThan(0);
  return Object.fromEntries(found[0]![1]!.split(";").map((d) => d.trim()).filter(Boolean).map((d) => {
    const at = d.indexOf(":");
    return [d.slice(0, at).trim(), d.slice(at + 1).trim()];
  }));
}
const root = rule(twc, ":root");
/** Resolves a length made of px, var() of :root and calc(+, -, 2 *). */
function px(value: string): number {
  const expr = value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
    expect(root[name], name).toBeDefined();
    return `(${px(root[name]!)})`;
  }).replace(/calc\(/g, "(").replace(/(\d+(?:\.\d+)?)px/g, "$1");
  expect(expr).toMatch(/^[\d\s+\-*().]+$/);
  return Function(`return ${expr}`)() as number;
}

describe("the sticky header's height", () => {
  it("is made of the parts the header is drawn with: 115px full, 60px compact", () => {
    expect(px("var(--twc-header-full)")).toBe(115);
    expect(px("var(--twc-header-compact)")).toBe(60);
    expect(rule(twc, ".twc-header").padding).toBe("var(--twc-header-pad-top) var(--twc-gut, 40px) var(--twc-header-pad-bottom)");
    expect(rule(twc, ".twc-header__lockup").height).toBe("var(--twc-header-lockup)");
    expect(rule(twc, ".twc-header__mark").height).toBe("var(--twc-header-mark)");
    const compact = rule(twc, ".twc-header--compact");
    expect(compact["padding-block"]).toBe("var(--twc-header-pad-compact)");
    expect(px(compact["margin-bottom"]!) + px("var(--twc-header-compact)")).toBe(px("var(--twc-header-full)")); // nothing below moves
  });

  // Owner's decision, 2026-12-13: the site header sticks on phones too, as one row: the 52px lockup beside the links' 44px
  // row with 6px for each focus ring (72px), and 60px compact, the three-star mark beside the same row.
  it("is one row at 1100px and below: 72px full, 60px compact", () => {
    expect(px("var(--twc-header-full-narrow)")).toBe(72);
    expect(px("var(--twc-header-compact-narrow)")).toBe(60);
    expect(px("var(--twc-header-lockup-narrow)")).toBeLessThanOrEqual(px("var(--twc-header-row)") + 2 * px("var(--twc-header-nav-pad)"));
    expect(px("var(--twc-header-mark)")).toBeLessThanOrEqual(px("var(--twc-header-row)") + 2 * px("var(--twc-header-nav-pad)"));
    const narrow = twc.slice(twc.indexOf("@media (max-width: 1100px) {", twc.indexOf("/* 1100px and below: one sticky row")));
    expect(narrow).toMatch(/^@media \(max-width: 1100px\) \{\s*\.twc-header \{ gap: var\(--twc-space-16\); padding-block: var\(--twc-header-pad-narrow\); \}/);
    expect(narrow).toMatch(/\.twc-nav \{[^}]*padding: var\(--twc-header-nav-pad\) var\(--twc-gut, 20px\) var\(--twc-header-nav-pad\) 12px;/);
    const compact = narrow.match(/\.twc-header--compact \{ padding-block: ([^;]+); margin-bottom: ([^;]+);/)!;
    expect(compact[1]).toBe("var(--twc-header-pad-compact-narrow)");
    expect(px(compact[2]!) + px("var(--twc-header-compact-narrow)")).toBe(px("var(--twc-header-full-narrow)")); // nothing below moves
  });

  it("is AirShell's top bar's height too", () => {
    expect(rule(app, ".air-top").padding).toBe("var(--twc-header-pad-top) var(--twc-gut) var(--twc-header-pad-bottom)");
    expect(rule(app, ".air-brand img").height).toBe("var(--twc-header-lockup)");
  });

  it("is what a page keeps clear: full while the header or the top bar sticks, compact once it shrinks, the site header's row at 1100px and below", () => {
    expect(root["--twc-header-h"]).toBe("0px"); // a page with neither, and AirShell below 1100px, where its top bar scrolls away
    const desktop = twc.slice(twc.indexOf("@media (min-width: 1101px) {"));
    expect(desktop).toMatch(/^@media \(min-width: 1101px\) \{\s*:root:has\(\.twc-header, \.air-top\) \{ --twc-header-h: var\(--twc-header-full\); \}\s*:root:has\(\.twc-header--compact\) \{ --twc-header-h: var\(--twc-header-compact\); \}\s*\}\s*@media \(max-width: 1100px\) \{\s*:root:has\(\.twc-header\) \{ --twc-header-h: var\(--twc-header-full-narrow\); \}\s*:root:has\(\.twc-header--compact\) \{ --twc-header-h: var\(--twc-header-compact-narrow\); \}/);
  });

  it("keeps a linked section and a focused field out from under the header, and above the open save bar", () => {
    expect(rule(twc, "html")["scroll-padding-top"]).toBe("var(--twc-header-h)");
    expect(rule(read("../ui/save-bar.css"), "html:has(.app-savebar:not([data-away]))")["scroll-padding-bottom"]).toBe("var(--twc-savebar-h, 96px)");
  });

  it("is the one source for every bar and offset under the header", () => {
    expect(rule(read("../ui/form.css"), ".twc-fprogress").top).toBe("var(--twc-header-h)");
    expect(app).toMatch(/\.dmap-wrap \{ position: sticky; top: calc\(var\(--twc-header-h\) \+ 17px\); \}/);
    // A section's own margin is only the gap below the header, never the header again.
    for (const [css, selector] of [[library, ".air-card"], [app, ".air-phead"], [sections, ".twc-cband"]] as const) {
      const margins = [...css.matchAll(new RegExp(`${selector.replace(".", "\\.")} \\{[^}]*scroll-margin-top: ([^;]+);`, "g"))];
      expect(margins.length, selector).toBeGreaterThan(0);
      for (const [, margin] of margins) expect(px(margin!), selector).toBeLessThanOrEqual(16);
    }
    expect(all).not.toMatch(/(?:[{;]\s*top|scroll-margin(?:-top)?)\s*:\s*(?:calc\(\s*)?(?:115|60|120|132)px/);
    // The page's own sticky panels (the FAQ's topics, an event's RSVP) sit under the header too, never at a fixed rem.
    for (const file of ["src/routes/faq.tsx", "src/features/cal/rsvp.tsx"]) {
      const source = readFileSync(`${process.cwd()}/${file}`, "utf8");
      expect(source, file).toContain("lg:sticky lg:top-[calc(var(--twc-header-h)_+_16px)]");
      expect(source, file).not.toMatch(/lg:top-\d/);
    }
  });
});
