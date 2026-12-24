// @vitest-environment jsdom
// T26: WCAG AA contrast, asserted against the real token values in theme.css.
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Input, MemberCard, Navbar, Statement, Tabs, buttonVariants, type MemberProfile } from "@/index";
import { blend, contrast, tokens } from "@/test/contrast";
import { installDomStubs } from "@/test/dom";
import { KIND_COLOURS } from "@/features/cal/event-state";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

installDomStubs();
afterEach(cleanup);

const { light, night } = tokens;
const HOODS = ["lic", "sunnyside", "astoria", "jackson-heights", "elmhurst", "forest-hills", "rego-park"] as const;
const AA = 4.5;
const AA_LARGE = 3; // ≥ 24px regular: every serif use below
const classes = (el: Element) => (el.getAttribute("class") ?? "").split(/\s+/);

describe("contrast helper", () => {
  it("matches known WCAG ratios", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(blend("#000000", "#ffffff", 0.5)).toBe("#808080");
  });
});

describe("primary button", () => {
  it("fills with the darker sky-strong variant; sky itself is untouched", () => {
    expect(light.sky).toBe("#1f8ad6");
    const cls = buttonVariants().split(" ");
    expect(cls).toContain("bg-sky-strong");
    expect(cls).toContain("text-sky-ink");
    expect(contrast(light["sky-strong"], light["sky-ink"])).toBeGreaterThanOrEqual(AA);
  });

  it("darkens (never brightens) on hover, so the hover state stays AA too", () => {
    const hover = buttonVariants().split(" ").find((c) => c.startsWith("hover:brightness-"));
    expect(Number(hover?.split("-").pop())).toBeLessThanOrEqual(100);
  });
});

describe("ink-faint", () => {
  it("statement and idle tabs use it, at ≥ 3:1 (large text) on light and night canvas", () => {
    render(<Statement text="Lead words fade out" lead={1} />);
    expect(classes(screen.getByText(/fade out/))).toContain("text-ink-faint");
    render(<Tabs items={[{ label: "One", content: "a" }, { label: "Two", content: "b" }]} />);
    expect(classes(screen.getByRole("tab", { name: "Two" }))).toContain("text-ink-faint");
    expect(contrast(light["ink-faint"], light.canvas)).toBeGreaterThanOrEqual(AA_LARGE);
    expect(contrast(night["ink-faint"], night.canvas)).toBeGreaterThanOrEqual(AA_LARGE);
  });

  it(".tone-light repeats every light token value", () => {
    const css = readFileSync(`${process.cwd()}/src/design-system/styles/theme.css`, "utf8");
    const forced = [...css.slice(css.indexOf(".tone-light")).matchAll(/--bl-([\w-]+):\s*(#[0-9a-f]{6})/gi)];
    expect(forced.length).toBeGreaterThan(5);
    for (const [, name, hex] of forced) expect({ name, hex: hex.toLowerCase() }).toEqual({ name, hex: light[name] });
  });

  it("placeholders use ink-muted at reduced alpha: ≥ 4.5:1 on canvas and surface, and still lighter than typed ink", () => {
    render(<Input placeholder="Your name" />);
    const cls = classes(screen.getByPlaceholderText("Your name")).find((c) => c.startsWith("placeholder:text-ink-muted"));
    const alpha = Number(cls?.split("/")[1] ?? 100) / 100;
    for (const t of [light, night]) {
      for (const bg of [t.canvas, t.surface]) expect(contrast(blend(t["ink-muted"], bg, alpha), bg)).toBeGreaterThanOrEqual(AA);
    }
    expect(contrast(blend(light["ink-muted"], light.canvas, alpha), light.ink)).toBeGreaterThanOrEqual(AA_LARGE);
  });
});

describe("catalogue card", () => {
  const member: MemberProfile = {
    id: "m1", name: "Test Member", role: "Founder", business: "Studio", neighborhood: "Astoria",
    specialty: "", bio: "", lookingFor: "", image: "/x.jpg", imageAlt: "Portrait",
  };

  it("is always a night card, so number and label read on every neighborhood colour", () => {
    const { container } = render(<MemberCard member={member} variant="catalogue" tone={{ color: light.astoria }} catalogueNumber={7} />);
    expect(classes(container.querySelector("article")!)).toContain("tone-night");
    expect(classes(screen.getByLabelText("Catalogue number 7").firstElementChild!)).toContain("text-canvas");
    for (const hood of HOODS) {
      expect({ hood, number: contrast(night.canvas, light[hood]) >= AA_LARGE }).toEqual({ hood, number: true });
      expect({ hood, label: contrast(light[hood], night.canvas) >= AA }).toEqual({ hood, label: true });
    }
  });

  it("without a tone, the number is ink on surface", () => {
    render(<MemberCard member={member} variant="catalogue" catalogueNumber={3} />);
    expect(classes(screen.getByLabelText("Catalogue number 3").firstElementChild!)).toContain("text-ink");
    expect(contrast(night.ink, night.surface)).toBeGreaterThanOrEqual(AA_LARGE);
  });
});

describe("mobile menu button", () => {
  const borderAlpha = (variant: "solid" | "hero" | "overlay") => {
    render(<Navbar variant={variant} brand="Brand" links={[{ label: "Members", href: "/members" }]} />);
    const border = classes(screen.getByRole("button", { expanded: false })).find((c) => c.startsWith("border-current"));
    cleanup();
    return Number(border?.split("/")[1] ?? 100) / 100;
  };

  it("has a border of at least 3:1: ink on the light bar, white over the hero sky", () => {
    expect(contrast(blend(light.ink, light.canvas, borderAlpha("solid")), light.canvas)).toBeGreaterThanOrEqual(AA_LARGE);
    for (const v of ["hero", "overlay"] as const) {
      expect(contrast(blend("#ffffff", light.sky, borderAlpha(v)), light.sky)).toBeGreaterThanOrEqual(AA_LARGE);
    }
  });
});

describe("internal tools (the canvas kit: /account, /directory, /feed, /admin)", () => {
  // [text, background]: every pair the signed-in pages use. Inside `.air` errors are wine (`air-red`, which `.air`
  // points `danger` at) and links and focus are cobalt (`app-accent`); white is the label on the ink and wine pills.
  // Ink on the colour fields (lime, blush, lilac, butter, stone, mint) is the public palette's test below: `.air`
  // turns muted text and links on a field to ink.
  const t: Record<string, string> = { ...light, white: "#ffffff" };
  const pairs: [string, string][] = [
    ["air-navy", "air-paper"], ["air-navy", "air-sky"], ["air-navy", "air-tint"],
    ["air-muted", "air-paper"], ["air-muted", "air-sky"], ["air-muted", "air-tint"],
    ["air-red", "air-paper"], ["air-red", "air-sky"], ["air-red", "air-tint"], ["white", "air-red"],
    ["air-paper", "air-navy"], ["white", "air-navy"], ["air-navy", "white"], ["air-muted", "white"],
    ["app-accent", "air-paper"], ["app-accent", "air-tint"],
    // A chip waiting on someone, a settled one, and a form's open / always-on pill.
    ["air-navy", "app-pending"], ["air-navy", "air-pending"], ["air-navy", "app-ok"], ["app-gel-ink", "app-gel"], ["app-gel-green-ink", "app-gel-green"],
  ];
  it.each(pairs)("%s on %s clears AA", (fg, bg) => {
    expect(contrast(t[fg as keyof typeof t], t[bg as keyof typeof t])).toBeGreaterThanOrEqual(AA);
  });

  it("`.air` points danger at wine, so errors clear AA on the stone notices too", () => {
    const css = readFileSync(`${process.cwd()}/src/app/twc-app.css`, "utf8");
    expect(css).toMatch(/\.air \{[^}]*--bl-danger: var\(--bl-air-red\)/);
  });
});

describe("internal-page app shell (app palette)", () => {
  // [text, background, alpha of a tinted background over `app`]: every text pair the app shell (/account, /admin) uses.
  // app = paper cards/sidebar/top bar, app-sunken = cream background, sub-panels, date tiles and notices.
  const pairs: [string, string, number?][] = [
    ["ink", "app"], ["ink", "app-sunken"], ["ink-muted", "app"], ["ink-muted", "app-sunken"], ["app-muted", "app"], ["app-muted", "app-sunken"],
    ["app-accent", "app"], ["app-accent", "app-sunken"], ["danger", "app"], ["danger", "app-sunken"],
    // The current nav pill: paper text on ink.
    ["app", "ink"],
    // Status chips and notices: ink on sun (pending) and mint (ok); danger on cream (declined) is above.
    ["ink", "app-pending"], ["ink", "app-ok"],
    // The gel pill (an open form): its label on the brightest and the palest blue of the gradient.
    ["app-gel-ink", "app-gel"], ["app-gel-ink", "app-gel-soft"],
    ["app-gel-green-ink", "app-gel-green"], ["app-gel-green-ink", "app-gel-green-soft"],
    // Page intros, section heads and their links sit straight on the sage ground (both ends of its gradient).
    // Errors never do: a shell-level alert sits on a paper tile, because danger misses AA on the sage.
    ...["app-ground", "app-ground-warm"].flatMap((g): [string, string][] =>
      ["ink", "ink-muted", "app-muted", "app-accent"].map((fg) => [fg, g])),
  ];

  it.each(["light", "night"] as const)("every text pair clears AA in %s", (mode) => {
    const t = tokens[mode];
    for (const [fg, bg, alpha] of pairs) {
      const back = alpha === undefined ? t[bg] : blend(t[bg], t.app, alpha);
      expect({ fg, bg, ok: contrast(t[fg], back) >= AA }).toEqual({ fg, bg, ok: true });
    }
  });

  it("the internal-tool sources use the tokens, never raw hex or palette colours", () => {
    const read = (f: string) => readFileSync(`${process.cwd()}/${f}`, "utf8");
    const dir = (d: string) => readdirSync(`${process.cwd()}/${d}`).filter((f) => /\.tsx?$/.test(f)).map((f) => `${d}/${f}`);
    const src = [
      ...dir("src/features/account"), ...dir("src/features/feed"), ...dir("src/features/admin").filter((f) => !f.includes(".test.")), "src/features/forms/FormEditor.tsx",
      "src/features/cal/admin-ui.tsx", "src/features/directory/MemberDirectory.tsx", "src/routes/_authenticated/feed.tsx",
      ...dir("src/ui"), "src/app/layout/AppShell.tsx", "src/app/layout/app-ui.tsx", "src/app/layout/app-classes.ts",
      "src/routes/_authenticated/account.tsx", "src/routes/_authenticated/_admin/admin.tsx",
    ].map(read).join("\n");
    expect(src).toMatch(/text-app-muted/);
    expect(src).toMatch(/text-app-accent/);
    expect(src).not.toMatch(/app-glass|app-tiles/);
    expect(src).not.toMatch(/(?:bg|text|border|fill|stroke|ring|outline)-\[#|(?:bg|text|border)-(?:zinc|gray|neutral|slate|blue)-\d/);
  });
});

describe("public scrapbook palette (--color-sb-* in styles.css)", () => {
  const css = readFileSync(`${process.cwd()}/src/styles.css`, "utf8");
  const sb: Record<string, string> = {
    ...Object.fromEntries([...css.matchAll(/--color-sb-([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2].toLowerCase()])),
    white: "#ffffff",
  };
  const twc = readFileSync(`${process.cwd()}/src/app/twc.css`, "utf8");

  // [text, background]: every colour field keeps ink text (the canvas rule), the role pairs on paper and stone, and
  // cobalt (links, Join) on paper, stone and as a fill under white.
  const fields = ["tomato", "sky", "blush", "butter", "lime", "khaki", "slate", "sage", "lilac", "grey",
    "band-lime", "band-purple", "band-red", "band-butter", "band-grey", "card-ground",
    "ev-green", "ev-mint", "ev-sea", "ev-peri", "ev-sky", "ev-violet", "ev-marigold", "ev-pink", "ev-tangerine", "ev-coral", "gold",
    "tier-peri", "tier-pink", "tier-blush", "tier-mint"];
  const pairs: [string, string][] = [
    ...fields.map((bg) => ["ink", bg] as [string, string]),
    ["muted", "paper"], ["muted", "cream"], ["blue-ink", "paper"], ["blue-ink", "cream"],
    ["white", "cobalt"], ["white", "wine"], ["danger", "paper"], ["ink", "paper"], ["ink", "cream"],
  ];
  // The founding sign (`.ui-fsign`, cobalt) before a name: 3:1 is a graphic's bar, and it stands on a white card or sheet, or the stone ground.
  it.each(["paper", "cream", "grey"])("the founding sign's cobalt clears the 3:1 bar for graphics on %s", (bg) => {
    expect(contrast(sb["blue-ink"], sb[bg])).toBeGreaterThanOrEqual(3);
  });
  it.each(pairs)("%s on %s clears AA", (fg, bg) => {
    expect(sb[fg]).toBeDefined();
    expect(sb[bg]).toBeDefined();
    expect(contrast(sb[fg], sb[bg])).toBeGreaterThanOrEqual(AA);
  });

  it("sage and tomato fields take ink, never white (white fails AA on both)", () => {
    expect(contrast(sb.white, sb.sage)).toBeLessThan(AA);
    expect(contrast(sb.white, sb.tomato)).toBeLessThan(AA);
    expect(twc).not.toMatch(/\.twc-stamp--(olive|terracotta) \{[^}]*color: #fff;/);
  });

  it("initials are ink on each of the avatar's nine fields", () => {
    const fields = [...readFileSync(`${process.cwd()}/src/ui/avatar.css`, "utf8").matchAll(/--field: var\(--color-sb-([\w-]+)\)/g)].map((m) => m[1]!);
    expect(fields).toHaveLength(9);
    for (const f of fields) expect(contrast(sb.ink, sb[f]), f).toBeGreaterThanOrEqual(AA);
  });

  it("links on any colour field are ink, since cobalt misses AA on several fields", () => {
    const sections = readFileSync(`${process.cwd()}/src/app/twc-sections.css`, "utf8");
    for (const f of ["sky", "band-purple", "sage", "tomato"]) expect(contrast(sb["blue-ink"], sb[f]), f).toBeLessThan(AA);
    expect(sections).toMatch(/\[class\*="twc-c-"\]:not\(\.twc-c-ink\) \.twc-inlink \{ color: var\(--color-sb-ink\); \}/);
  });

  it("field placeholders are the solid muted token, never a fainter blend", () => {
    expect(readFileSync(`${process.cwd()}/src/ui/input.css`, "utf8")).toMatch(/\.twc-input::placeholder \{ color: var\(--color-sb-muted\); \}/);
  });

  const pub = readFileSync(`${process.cwd()}/src/app/twc-public.css`, "utf8");
  const kinds = [...pub.matchAll(/\.twc-kind--(\d+) \{ background: var\(--color-sb-([\w-]+)\); \}/g)].map((m) => [Number(m[1]), m[2]] as const);

  it("every event kind field is one of the ink-checked fields above, but incubator's cobalt, whose words are paper", () => {
    // Thirteen: the canvas's eight kinds, then the five left for categories outside them (KIND_EXTRAS in event-state.ts).
    expect(kinds.map(([n]) => n)).toEqual(Array.from({ length: KIND_COLOURS }, (_, i) => i));
    expect(kinds).toHaveLength(13);
    for (const [, k] of kinds) {
      if (k !== "cobalt") expect(fields).toContain(k);
      expect(contrast(k === "cobalt" ? sb.paper : sb.ink, sb[k]), k).toBeGreaterThanOrEqual(AA);
    }
    // The canvas's own accent per kind, in CANVAS_KINDS' order (zoom, coffee, panel, market, meetup, workshop, incubator,
    // happy hour); ink fails AA on incubator's cobalt, so it alone has paper words, as the canvas gives it.
    expect(kinds.slice(0, 8).map(([, k]) => k)).toEqual(["tomato", "khaki", "lime", "blush", "butter", "lilac", "cobalt", "sky"]);
    expect(pub).toMatch(/\.twc-kind--6 \{ color: var\(--color-sb-paper\); \}/);
    // The extras: only accents and event-kind tokens, ink text on each.
    expect(kinds.slice(8).map(([, k]) => k)).toEqual(["ev-green", "sage", "ev-mint", "slate", "ev-peri"]);
    expect(contrast(sb.ink, sb.cobalt)).toBeLessThan(AA);
    expect(pub).toMatch(/\.twc-kind \{ background: var\(--color-sb-cream\); color: var\(--color-sb-ink\); \}/);
  });

  it("no two kind colours, nor any and the shared stone, are closer than the canvas's own closest pair of kinds", () => {
    // CIEDE2000 between two sRGB hex colours.
    const lab = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
      const [x, y, z] = [(0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, 0.2126 * r + 0.7152 * g + 0.0722 * b, (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883].map(f);
      return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
    };
    const deltaE = (one: string, two: string) => {
      const [[L1, a1, b1], [L2, a2, b2]] = [lab(one), lab(two)];
      const rad = Math.PI / 180;
      const cBar = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2;
      const g = 0.5 * (1 - Math.sqrt(cBar ** 7 / (cBar ** 7 + 25 ** 7)));
      const [p1, p2] = [(1 + g) * a1, (1 + g) * a2];
      const [C1, C2] = [Math.hypot(p1, b1), Math.hypot(p2, b2)];
      const hue = (b: number, a: number) => ((Math.atan2(b, a) / rad) + 360) % 360;
      const [h1, h2] = [hue(b1, p1), hue(b2, p2)];
      let dh = h2 - h1;
      if (C1 * C2 === 0) dh = 0; else if (dh > 180) dh -= 360; else if (dh < -180) dh += 360;
      const dH = 2 * Math.sqrt(C1 * C2) * Math.sin((dh / 2) * rad);
      const [lBar, cp] = [(L1 + L2) / 2, (C1 + C2) / 2];
      const hBar = C1 * C2 === 0 ? h1 + h2 : Math.abs(h1 - h2) <= 180 ? (h1 + h2) / 2 : h1 + h2 < 360 ? (h1 + h2 + 360) / 2 : (h1 + h2 - 360) / 2;
      const t = 1 - 0.17 * Math.cos((hBar - 30) * rad) + 0.24 * Math.cos(2 * hBar * rad) + 0.32 * Math.cos((3 * hBar + 6) * rad) - 0.2 * Math.cos((4 * hBar - 63) * rad);
      const sl = 1 + (0.015 * (lBar - 50) ** 2) / Math.sqrt(20 + (lBar - 50) ** 2);
      const [sc, sh] = [1 + 0.045 * cp, 1 + 0.015 * cp * t];
      const rt = -Math.sin(2 * 30 * Math.exp(-(((hBar - 275) / 25) ** 2)) * rad) * 2 * Math.sqrt(cp ** 7 / (cp ** 7 + 25 ** 7));
      return Math.sqrt(((L2 - L1) / sl) ** 2 + ((C2 - C1) / sc) ** 2 + (dH / sh) ** 2 + rt * ((C2 - C1) / sc) * (dH / sh));
    };
    expect(deltaE("#ffffff", "#000000")).toBeCloseTo(100, 0);
    expect(deltaE(sb.blush, sb.blush)).toBe(0);
    const names = [...kinds.map(([, k]) => k), "cream"];
    const pairsOf = (list: string[]) => list.flatMap((one, i) => list.slice(i + 1).map((two) => [one, two, deltaE(sb[one], sb[two])] as const));
    // The canvas's eight set the bar: blush and lilac are its closest two.
    const canvas = pairsOf(names.slice(0, 8)).sort((x, y) => x[2] - y[2])[0];
    expect([canvas[0], canvas[1]]).toEqual(["blush", "lilac"]);
    for (const [one, two, d] of pairsOf(names)) expect(d, `${one} and ${two}`).toBeGreaterThanOrEqual(canvas[2]);
    // The two event-kind tokens left out are too close to stone or to another kind colour to mean a category of their own.
    expect(deltaE(sb["ev-sky"], sb.cream)).toBeLessThan(canvas[2]);
    expect(deltaE(sb["ev-sea"], sb["ev-mint"])).toBeLessThan(canvas[2]);
  });

  it("a notification's tile carries its mark on each of its colours, and its small words read on the card", () => {
    const css = readFileSync(`${process.cwd()}/src/ui/feed.css`, "utf8");
    const tones = [...css.matchAll(/data-tone="([a-z]+)"\] \{ --feed-tone: var\(--color-sb-([a-z-]+)\)/g)].map((m) => [m[1]!, m[2]!] as const);
    expect(tones.map(([tone]) => tone)).toEqual(["blush", "lilac", "sky", "butter", "lime", "ink", "wine"]);
    for (const [tone, token] of tones) expect(contrast(tone === "ink" || tone === "wine" ? sb.paper : sb.ink, sb[token]), tone).toBeGreaterThanOrEqual(AA);
    expect(contrast(sb.muted, sb.cream)).toBeGreaterThanOrEqual(AA); // read
    expect(contrast(sb.muted, sb.paper)).toBeGreaterThanOrEqual(AA);
  });

  it("the home page's colour fields carry ink, and their labels are ink rather than muted", () => {
    const home = readFileSync(`${process.cwd()}/src/routes/index.tsx`, "utf8") + ["Experiences", "Duo", "EventOffers"].map((f) => readFileSync(`${process.cwd()}/src/app/canvas/${f}.tsx`, "utf8")).join("\n");
    const sections = readFileSync(`${process.cwd()}/src/app/twc-sections.css`, "utf8");
    const homeCss = readFileSync(`${process.cwd()}/src/app/twc-home.css`, "utf8") + readFileSync(`${process.cwd()}/src/app/canvas/constellations.ts`, "utf8");
    // Bands, experience tiles and the panels: ink on each; the incubator tile is paper on cobalt.
    for (const field of ["band-lime", "band-purple", "sky", "band-butter", "band-red", "ev-green", "ev-marigold", "ev-pink", "ev-violet", "ev-tangerine", "ev-coral", "blush"]) {
      expect(home + "\n" + homeCss, field).toMatch(new RegExp(`(twc-c-|bg-sb-|--color-sb-)${field}\\b`));
      expect(contrast(sb.ink, sb[field]), field).toBeGreaterThanOrEqual(AA);
    }
    expect(home).toMatch(/bg-sb-cobalt twc-tile--dark/);
    expect(sections).toMatch(/\.twc-tile\.twc-tile--dark \{ color: var\(--color-sb-paper\); \}/);
    expect(contrast(sb.paper, sb.cobalt)).toBeGreaterThanOrEqual(AA);
    // Muted eyebrows fail AA on sky; on the panels they are forced to ink.
    expect(home).toMatch(/twc-panel twc-c-sky">\s*<span className="twc-eyebrow text-sb-ink!"/);
  });

  // The Lexicon card and profile (spec §1): each constellation's colour on the tab, pills, mat, "In common" strip and
  // calendar dates, always under ink; the mat is that colour lightened toward paper, so it only gains contrast.
  it("Lexicon: every constellation colour is a field whose ink pair is checked, and every --con fill sets ink", () => {
    const lex = readFileSync(`${process.cwd()}/src/app/twc-lexicon.css`, "utf8");
    const cons = [...lex.matchAll(/\[data-con="(\w+)"\] \{ --con: var\(--color-sb-([\w-]+)\); \}/g)].map((m) => [m[1], m[2]] as const);
    expect(cons.map(([id]) => id)).toEqual(["nb", "wq", "sb", "uptown", "downtown"]);
    expect(Object.fromEntries(cons)).toEqual({ nb: "band-lime", wq: "band-purple", sb: "sky", uptown: "band-butter", downtown: "band-red" });
    for (const [, field] of cons) {
      expect(fields).toContain(field);
      expect(contrast(sb.ink, blend(sb[field]!, sb.paper, 0.55))).toBeGreaterThanOrEqual(AA);
    }
    // A text-less ::after bar is the one fill with no words on it.
    const fills = lex.match(/[^{}]+\{[^}]*background: (?:var\(--con\)|color-mix\(in srgb, var\(--con\)[^)]*\))[^}]*\}/g) ?? [];
    expect(fills.some((r) => r.includes(".lex-mat"))).toBe(true);
    for (const rule of fills.filter((r) => !r.includes("::after"))) {
      expect(rule, rule).toMatch(/color: var\(--color-sb-ink\)/);
    }
    expect(lex).toMatch(/\.lex-tab \{[^}]*background: var\(--con\); color: var\(--color-sb-ink\);/);
    expect(lex).toMatch(/\.lex-both \{[^}]*background: var\(--con\); color: var\(--color-sb-ink\);/);
    expect(lex).toMatch(/\.lex-washi \{[^}]*color: var\(--color-sb-ink\);/);
    expect(lex).toMatch(/\.lex-ribbon \{[^}]*background: var\(--color-sb-gold\); color: var\(--color-sb-ink\);/);
  });

  // A member's book (DESIGN.md "Profile"): cream pages on a navy board, each page's own colour on the cream, on its light
  // tint of it, and under white on its buttons and its tab in the index.
  it("a member's book: every page colour reads on the cream, on its own tint, and under paper", () => {
    const book = readFileSync(`${process.cwd()}/src/app/twc-book.css`, "utf8");
    const colours = new Set([...book.matchAll(/--(?:page|board): var\(--color-sb-([\w-]+)\)/g)].map((m) => m[1]!));
    expect([...colours].sort()).toEqual(["book-green", "book-navy", "book-red", "cobalt", "ink"]);
    for (const c of colours) {
      expect(contrast(sb[c]!, sb["book-paper"]!), `${c} on cream`).toBeGreaterThanOrEqual(AA);
      expect(contrast(sb[c]!, blend(sb[c]!, sb["book-paper"]!, 0.12)), `${c} on its tint`).toBeGreaterThanOrEqual(AA);
      expect(contrast(sb.paper!, sb[c]!), `paper on ${c}`).toBeGreaterThanOrEqual(AA);
    }
    for (const c of ["ink", "muted"]) expect(contrast(sb[c]!, sb["book-paper"]!), c).toBeGreaterThanOrEqual(AA);
    expect(contrast(sb["book-navy"]!, sb["stone-shelf"]!)).toBeGreaterThanOrEqual(AA); // a tab at rest
    expect(contrast(sb["book-navy"]!, sb["stone-rule"]!)).toBeGreaterThanOrEqual(AA); // and pointed at
  });

  // The form pages (sub-project 3) set ink text on every colour field, and muted words only on paper or stone.
  it("every colour field on the form pages and sign-in is one whose ink pair is checked above", () => {
    const files = [
      "src/routes/join.tsx", "src/routes/review.tsx", "src/routes/spotlight.tsx", "src/routes/contact.tsx", "src/routes/partnerships.tsx",
      "src/routes/events_.propose.tsx", "src/routes/events_.host.tsx",
      "src/routes/f.$slug.tsx", "src/routes/auth.tsx", "src/routes/reset-password.tsx", "src/routes/verified.tsx", "src/app/auth-ui.tsx",
      "src/features/applications/ApplicationForm.tsx", "src/features/applications/AreaChoice.tsx",
      "src/features/member-links/ReviewForm.tsx", "src/features/member-links/SpotlightForm.tsx",
      "src/features/contact/ContactForm.tsx", "src/features/contact/PartnershipForm.tsx", "src/features/contact/EventRequestForm.tsx", "src/features/forms/CustomForm.tsx",
    ];
    const used = new Set(files.flatMap((f) => [...readFileSync(`${process.cwd()}/${f}`, "utf8").matchAll(/twc-c-([\w-]+)/g)].map((m) => m[1])));
    expect(used.size).toBeGreaterThan(0);
    // stone is sb-cream, checked with ink and muted above.
    expect([...used].filter((c) => c !== "stone" && !fields.includes(c))).toEqual([]);
    const forms = readFileSync(`${process.cwd()}/src/app/twc-forms.css`, "utf8");
    expect(forms).toMatch(/\.twc-fieldc \{[^}]*color: var\(--color-sb-ink\);/);
    expect(forms).toMatch(/\.twc-fieldc \.twc-inlink \{ color: var\(--color-sb-ink\); \}/);
    expect(readFileSync(`${process.cwd()}/src/ui/choice.css`, "utf8")).toMatch(/\.twc-farea \{[^}]*color: var\(--color-sb-ink\);/);
    expect(readFileSync(`${process.cwd()}/src/ui/sent.css`, "utf8")).toMatch(/\.twc-fdone \{[^}]*color: var\(--color-sb-ink\);/);
  });
});

// Focus rings (audit A-47, WCAG 2.4.7 and 1.4.11): a ring needs 3:1 against what it is drawn on, and must not be hidden
// or look like another state.
describe("focus rings", () => {
  const read = (file: string) => readFileSync(`${process.cwd()}/src/${file}`, "utf8");
  const styles = read("styles.css"), pub = read("app/twc-public.css"), sections = read("app/twc-sections.css"), app = read("app/twc-app.css");
  const sb: Record<string, string> = Object.fromEntries([...styles.matchAll(/--color-sb-([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const RING = 3;
  /** Splits a stylesheet into what is inside its `@layer <name> { … }` blocks (matched brace for brace) and the rest. */
  const layered = (css: string, name: string): [string, string] => {
    let inside = "", outside = "", at = 0;
    for (let open = css.indexOf(`@layer ${name} {`); open !== -1; open = css.indexOf(`@layer ${name} {`, at)) {
      outside += css.slice(at, open);
      let depth = 0, i = css.indexOf("{", open);
      for (; i < css.length; i++) { if (css[i] === "{") depth++; else if (css[i] === "}" && --depth === 0) break; }
      inside += css.slice(css.indexOf("{", open) + 1, i);
      at = i + 1;
    }
    return [inside, outside + css.slice(at)];
  };

  it("the chosen booking day (an ink fill) takes a paper ring, inset on the ink", () => {
    expect(pub).toMatch(/\.twc-daypick button\[aria-pressed="true"\] \{[^}]*background: var\(--color-sb-ink\);/);
    expect(pub).toMatch(/\.twc-daypick button\[aria-pressed="true"\]:focus-visible \{ outline-color: var\(--color-sb-paper\); \}/);
    expect(contrast(sb.paper, sb.ink)).toBeGreaterThanOrEqual(RING);
    expect(contrast(sb.ink, sb.ink)).toBeLessThan(RING); // what it had: ink on ink
  });

  it("a button on cobalt takes a paper ring, since ink on cobalt is 2.1:1", () => {
    expect(sections).toMatch(/\.twc-c-cobalt \{[^}]*background: var\(--color-sb-cobalt\);/);
    const button = read("ui/button.css");
    expect(button).toMatch(/\.twc-btn--on-cobalt \{[^}]*--ui-focus: var\(--color-sb-paper\);/);
    expect(button).toMatch(/\.twc-btn--paper \{[^}]*--ui-focus: var\(--color-sb-paper\);/); // drawn on ink fields
    expect(button).toMatch(/:focus-visible \{ outline: 2px solid var\(--ui-focus\);/);
    expect(read("ui/field.css")).toMatch(/:is\([^)]*\.twc-c-cobalt[^)]*\) \{[^}]*--ui-focus: var\(--color-sb-paper\);/);
    expect(contrast(sb.ink, sb.cobalt)).toBeLessThan(RING);
    expect(contrast(sb.paper, sb.cobalt)).toBeGreaterThanOrEqual(RING);
  });

  // The membership tiers (the owner's Claude export, 2026-12-18): an ink section, each card a colour field over a lighter one.
  it("the tiers' words: the head on ink, ink on every field but cobalt's, white on cobalt, the badge cobalt on white", () => {
    expect(sections).toMatch(/\.twc-arches \{[^}]*background: var\(--color-sb-ink\);[^}]*color: var\(--color-sb-ground\);/);
    expect(sections).toMatch(/\.twc-arches__head :is\(\.twc-eyebrow, \.twc-lede\) \{ color: var\(--color-sb-ground\); \}/);
    expect(contrast(sb.ground, sb.ink)).toBeGreaterThanOrEqual(AA);
    expect(sections).toMatch(/\.twc-arch \{[^}]*--tier-top: var\(--color-sb-tier-peri\); --tier-bot: var\(--color-sb-paper\);[^}]*(?<!-)color: var\(--color-sb-ink\);/);
    expect(sections).toMatch(/\.twc-arch--member \{ --tier-top: var\(--color-sb-tier-pink\); --tier-bot: var\(--color-sb-tier-blush\); \}/);
    expect(sections).toMatch(/\.twc-arch--business \{ --tier-top: var\(--color-sb-cobalt\); --tier-bot: var\(--color-sb-tier-mint\); \}/);
    expect(sections).toMatch(/\.twc-arch--business \.twc-arch__top \{ color: var\(--color-sb-paper\); \}/);
    for (const field of ["tier-peri", "paper", "tier-pink", "tier-blush", "tier-mint"]) expect(contrast(sb.ink, sb[field]), field).toBeGreaterThanOrEqual(AA);
    expect(contrast(sb.paper, sb.cobalt)).toBeGreaterThanOrEqual(AA);
    expect(sections).toMatch(/\.twc-arch__badge \{[^}]*background: var\(--color-sb-paper\); color: var\(--color-sb-cobalt\);/);
    expect(contrast(sb.cobalt, sb.paper)).toBeGreaterThanOrEqual(AA);
  });

  it("a benefit line, its sentence (ink at 80%), its links and its ring are ink on the price fields, AA on all three", () => {
    expect(sections).toMatch(/\.twc-arch details p \{[^}]*color: color-mix\(in srgb, var\(--color-sb-ink\) 80%, transparent\);/);
    expect(sections).toMatch(/\.twc-arch details a \{ color: inherit;[^}]*text-decoration: underline;/);
    expect(sections).toMatch(/\.twc-arch details a:focus-visible \{ outline: 2px solid currentColor;/);
    for (const field of ["paper", "tier-blush", "tier-mint"]) {
      expect(contrast(blend(sb.ink, sb[field], 0.8), sb[field]), field).toBeGreaterThanOrEqual(AA);
      expect(contrast(sb.ink, sb[field]), field).toBeGreaterThanOrEqual(RING); // the summary's ink ring
    }
    // The ring disclosure's focus ring is the one --ui-focus, ink here.
    const disclosure = read("ui/disclosure.css");
    expect(disclosure).toMatch(/\.ui-details > summary:focus-visible \{ outline: 2px solid var\(--ui-focus\);/);
    expect(disclosure).not.toMatch(/\.ui-details--ring > summary:focus-visible[^{]*\{[^}]*outline(?:-color)?:/);
  });

  // Audit A-49, owner's answer to question 26: nothing on the directory map takes focus (the select and the cards are
  // the keyboard path; directory-route.test.tsx), so it keeps no focus style that would suggest otherwise.
  it("a directory map area, callout or star has no focus style, since none of them takes focus", () => {
    expect(app).not.toMatch(/\.(mcon|mcall|mk)\b[^{},]*:focus/);
  });

  it("the rule that hides the ring on focus targets is layered with the kit's rings, so a target's own ring (the feed post) wins", () => {
    // Components, not base: in base the public kit's `:where(.twc-page) :focus-visible` ring would come back on the
    // h1 that route focus lands on; in components its id outranks that ring, and the utilities layer outranks it.
    const hide = /#main \[tabindex="-1"\]:focus \{ outline: none; \}/, kit = /:where\(\.twc-page\) :focus-visible \{ outline:/;
    const [inside, outside] = layered(styles, "components");
    expect(inside).toMatch(hide);
    expect(outside).not.toMatch(/#main \[tabindex="-1"\]:focus/);
    const [kitInside, kitOutside] = layered(read("app/twc.css"), "components");
    expect(kitInside).toMatch(kit);
    expect(kitOutside).not.toMatch(kit);
    expect(read("features/feed/FeedPost.tsx")).toMatch(/<article ref=\{self\} tabIndex=\{-1\} className=\{cn\("air-entry", ring\)\}/);
  });
});
