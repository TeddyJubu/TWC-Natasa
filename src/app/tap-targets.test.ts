// The 390px and accessibility pass (SYE-73): what the browser audit found, held in the stylesheets and components.
// Tap targets are 44px on phones (the header's rule, now every control the audit measured smaller), the Lexicon cover's
// outline pills reach only its own buttons (a descendant rule turned the Share and Introduce me dialogs' ink buttons ink
// on ink), and /account's hidden save bar no longer takes the clicks meant for the page under it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(`${process.cwd()}/src/app/${file}`, "utf8");

type Rule = { media: string[]; selectors: string[]; decls: Record<string, string> };
/** Every style rule of a stylesheet, with the @media preludes around it (@layer is transparent). */
function rules(css: string): Rule[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  const stack: string[] = [];
  let buf = "";
  for (const ch of src) {
    if (ch === "{") { stack.push(buf.trim()); buf = ""; }
    else if (ch === "}") {
      const prelude = stack.pop() ?? "";
      if (!prelude.startsWith("@") && buf.trim()) {
        const decls = Object.fromEntries(buf.split(";").map((d) => d.trim()).filter(Boolean).map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]));
        out.push({ media: stack.filter((s) => s.startsWith("@media")), selectors: prelude.split(",").map((s) => s.trim()), decls });
      }
      buf = "";
    } else buf += ch;
  }
  return out;
}
const PHONE = "@media (max-width: 640px)";
/** What `selector` resolves to for `prop`: the last rule naming it, on phones (base rules and phone rules) or wide. */
function value(file: string, selector: string, prop: string, phone: boolean): string | undefined {
  let found: string | undefined;
  for (const r of rules(read(file))) {
    if (!r.selectors.includes(selector) || !(prop in r.decls)) continue;
    if (r.media.length === 0 || (phone && r.media.every((m) => m === PHONE))) found = r.decls[prop];
  }
  return found;
}

describe("tap targets on phones (390px)", () => {
  it.each([
    ["twc.css", ".twc-nav .twc-btn", "min-height"], // the header's Join and Account pills (33px before)
    ["twc.css", ".twc-nav a:not(.twc-btn)", "min-width"], // Events, Log in (43px and 37px wide)
    ["twc.css", ".twc-footer__cols a", "min-height"], // the footer's links (20px)
    ["twc.css", ".twc-footer__cols a", "min-width"], // About, FAQ
    ["twc-sections.css", ".twc-bill button", "min-height"], // /membership's Monthly · Yearly (20px)
    ["twc-app.css", ".air-btn--sm", "min-height"], // /account's small pills (36px)
    ["twc-app.css", ".dir-filters .air-filter", "min-height"], // /directory's neighborhood filters (32px)
    ["twc-app.css", ".air-feed-filters .air-filter", "min-height"], // /feed's filters (32px, SYE-76)
    ["twc-app.css", ".air .dir-search .twc-input", "min-height"], // /directory's search (40px)
    ["twc-app.css", ".dir-select", "min-height"], // /directory's constellation select (40px)
    ["twc-app.css", "button.air-link", "min-height"], // "Add another", "Discard changes" (20px)
  ])("%s %s has %s 44px", (file, selector, prop) => {
    expect(value(file, selector, prop, true)).toBe("44px");
  });
  it("the constellation carousels' arrows are 44px on every width", () => {
    for (const file of ["twc-sections.css", "twc-home.css"]) {
      expect(value(file, ".twc-pf__btn", "width", false)).toBe("44px");
      expect(value(file, ".twc-pf__btn", "height", false)).toBe("44px");
    }
  });
  it("the card's turn-back circle keeps its 32px look with a 44px target", () => {
    expect(value("twc-lexicon.css", ".lex-turnback", "width", false)).toBe("32px");
    expect(value("twc-lexicon.css", ".lex-turnback::after", "inset", false)).toBe("-6px");
  });
});

describe("the Lexicon cover's actions", () => {
  it("style only the Share and Introduce me buttons themselves, never the buttons in their dialogs", () => {
    const cover = rules(read("twc-lexicon.css")).flatMap((r) => r.selectors).filter((s) => s.includes(".lex-cover-acts") && s.includes(".air-btn"));
    expect(cover.length).toBeGreaterThan(0);
    for (const s of cover) expect(s).toMatch(/^\.lex-cover-acts > \.air-btn/);
  });
});

describe("the sign-in pages' text links (SYE-76)", () => {
  it("are 44px tall: Forgot password?, Back to sign in, Not a member yet? Apply", async () => {
    const { slink } = await import("./auth-ui");
    expect(slink).toMatch(/\bmin-h-11\b/);
    expect(slink).toMatch(/\binline-flex\b/);
  });
});

describe("the event editor's way back (SYE-80)", () => {
  it("\"Back to events\" is a 44px target on the new and the edit page", () => {
    for (const page of ["admin_.events.new.tsx", "admin_.events.$uid.tsx"]) {
      const src = readFileSync(`${process.cwd()}/src/routes/_authenticated/_admin/${page}`, "utf8");
      expect(src).toMatch(/className=\{cn\(linkClass, "inline-flex min-h-11 items-center"\)\}>Back to events</);
    }
  });
});
