// @vitest-environment jsdom
import { AREAS } from "@/features/applications/schema";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { rememberPreview } from "@/app/site-preview";
import { JOIN_CLASS } from "@/app/layout/twc";
import { Icon } from "@/ui";
import type { Profile } from "@/features/members/queries";
import { renderWithQueries } from "@/test/dom";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
// The WebGL engine can't run in jsdom.
vi.mock("@/index", async (orig) => ({
  ...(await orig<object>()),
  CurvedGallery: () => <div data-testid="gallery" />,
}));

import { Route as Home } from "@/routes/index";
import { Route as About } from "@/routes/about";
import { Route as Join } from "@/routes/join";
import { Route as Faq } from "@/routes/faq";
import { Route as Fellowship } from "@/routes/fellowship";
import { Route as Account } from "@/routes/_authenticated/account";
import { Route as Admin } from "@/routes/_authenticated/_admin/admin";
import { Route as Colors } from "@/routes/colors";
import { Route as Typography } from "@/routes/typography";
import { Route as Components } from "@/routes/components";
import { Route as Constellations } from "@/routes/constellations";
import { Route as Membership } from "@/routes/membership";
import { Route as Leadership } from "@/routes/leadership";

vi.spyOn(Account, "useRouteContext").mockReturnValue({ user: { id: "u1" } } as never);
vi.spyOn(Admin, "useRouteContext").mockReturnValue({ user: { id: "u1", email: "rosa@x.test", name: "Rosa Diaz" } } as never);
// Without a loader run, the seeded queries below stand in for the loaders' data.
vi.spyOn(Home, "useLoaderData").mockReturnValue(undefined as never);
vi.spyOn(Join, "useLoaderData").mockReturnValue({ kind: "application", open: true, closed: null } as never);
vi.spyOn(Join, "useSearch").mockReturnValue({} as never);
afterEach(() => {
  cleanup();
});
type AnyRoute = { options: { component?: unknown; head?: unknown } };
const component = (route: AnyRoute) => route.options.component as React.ComponentType;
const meta = (route: AnyRoute) => ((route.options.head as () => { meta: Record<string, string>[] })().meta);

const profile: Profile = {
  id: "u1", full_name: "Rosa Diaz", role_title: "Founder", business: "Diaz Bakery", neighborhood: "Astoria",
  specialty: "Food", bio: "", looking_for: "", website: "", avatar_path: null, business_logo_url: null, cover_path: null, directory_visible: false,
  public_profile: false, status: "approved", catalogue_number: 27, member_since: "2026-01-05T12:00:00Z", card_color: "mustard", tier: "member", founding: false, ambassador: false, currently: "",
  created_at: "", updated_at: "",
};
const seed: [unknown[], unknown][] = [
  [["viewer"], { signedIn: true, member: true, admin: true }],
  [["directory"], []],
  [["applicant"], null],
  [["profile", "u1"], { profile, avatarUrl: undefined }],
  [["events"], []],
  [["rsvps", "u1"], []],
  [["booking", "u1"], null],
  [["intros", "u1", "Astoria"], []],
];

const live = {
  "/": Home, "/about": About, "/join": Join, "/account": Account, "/admin": Admin,
  "/constellations": Constellations, "/membership": Membership, "/leadership": Leadership,
} as const;
const showcase = { "/colors": Colors, "/typography": Typography, "/components": Components } as const;

/** The footer's link to each constellation's own application, as AppLayout.tsx writes it. */
const CONSTELLATION_LINK = '<Link key={short} to="/join" search={{ area: areaOf(short) }}>';

describe("live pages carry no showcase toolbar", () => {
  for (const [path, route] of Object.entries(live)) {
    it(`${path} renders its site navigation but no dark-theme toggle`, () => {
      const Page = component(route);
      renderWithQueries(<Page />, seed);
      // Every live page, /join included (owner's decision, 2026-12-13), carries the site's nav.
      expect(screen.getAllByRole("link", { name: "The Women’s Collective home" })[0].getAttribute("href")).toBe("/");
      expect(screen.queryByRole("button", { name: "Toggle dark theme" })).toBeNull();
      expect(screen.queryByRole("link", { name: "Typography" })).toBeNull();
    });
  }
});

describe("live pages: skip link and one main landmark", () => {
  for (const [path, route] of Object.entries(live)) {
    it(`${path} starts with a skip link to exactly one <main id="main">`, () => {
      const Page = component(route);
      const { container } = renderWithQueries(<Page />, seed);
      const mains = screen.getAllByRole("main");
      expect(mains).toHaveLength(1);
      expect(mains[0].id).toBe("main");
      expect(mains[0].tabIndex).toBe(-1);
      expect(mains[0].className.split(" ")).toContain("outline-none");
      const skip = container.querySelector("a")!;
      expect(skip.textContent).toBe("Skip to content");
      expect(skip.getAttribute("href")).toBe("#main");
      expect(skip.className).toBe("ui-skip"); // out of sight until it has the focus (ui/pager.css)
      // Nav first, footer (when present) last: both outside main.
      expect(mains[0].querySelector("header nav[aria-label='Main']")).toBeNull();
      expect(mains[0].querySelector("footer")).toBeNull();
    });
  }
});

describe("showcase pages keep the toolbar and stay out of search", () => {
  for (const [path, route] of Object.entries(showcase)) {
    it(`${path} renders the dark-theme toggle`, () => {
      const Page = component(route);
      const { container } = renderWithQueries(<Page />, seed);
      // By its attribute: a role or label query names everything on /components, seconds on a busy machine.
      expect(container.querySelector('button[aria-label="Toggle dark theme"]')).toBeTruthy();
    }, 45_000); // /components draws every specimen, whole admin panels among them: seconds, and past 15 s on the production server's gate (deploy of 35de419, 2026-12-15).

    it(`${path} is noindex`, () => {
      expect(meta(route)).toContainEqual({ name: "robots", content: "noindex" });
    });
  }

  it("leaving the showcase drops its dark theme, so live pages never inherit it", () => {
    const Page = component(Colors);
    const { unmount } = renderWithQueries(<Page />, seed);
    fireEvent.click(screen.getByRole("button", { name: "Toggle dark theme" }));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    unmount();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
});

describe("root route", () => {
  it("stays providers-only: no showcase or page chrome", () => {
    const root = readFileSync(resolve(process.cwd(), "src/routes/__root.tsx"), "utf8");
    expect(root).not.toMatch(/@\/showcase|@\/app\/layout\/(AppLayout|StatusPages)|\b(Navbar|Footer|Shell)\b/);
    // Route-change focus is a hook, not markup: the only layout import allowed here.
    // Focus after the new page has rendered: resolvedLocation lags location until lazy chunks and loaders finish.
    expect(root).toMatch(/resolvedLocation/);
    expect(root).toMatch(/useRouteFocus\(resolvedPathname\)/);
  });

  it("does not mount the star ImageTrail (live pages own it via AppPage)", () => {
    const root = readFileSync(resolve(process.cwd(), "src/routes/__root.tsx"), "utf8");
    expect(root).not.toMatch(/\bImageTrail\b/);
  });
});

// The legal pages are gone until they're written for real (docs/LEGAL-PAGES-REQUIRED.md): nothing may link them.
describe("AppNav", () => {
  const signedOut: [unknown[], unknown][] = [[["viewer"], { signedIn: false, member: false, admin: false }]];
  const NAV = [["Constellations", "/constellations"], ["Directory", "/directory"], ["Events", "/events"], ["Leadership", "/leadership"],
    ["Membership", "/membership"], ["Partner", "/partnerships"]];

  // The canvas's .twc-header (owner decision, 2026-11-26: no deliberate differences from the canvas).
  it("is the canvas header: the lockup, the links, Log in and the small ink Join pill, in that order", () => {
    renderWithQueries(<AppNav />, signedOut);
    const header = screen.getByRole("banner");
    expect(header.className).toBe("twc-header");
    const home = screen.getByRole("link", { name: "The Women’s Collective home" });
    expect(home.getAttribute("href")).toBe("/");
    expect(home.querySelector("img")!.getAttribute("width")).toBe("770"); // the canvas header's twc-ink.webp
    const nav = screen.getByRole("navigation", { name: "Main" });
    const links = [...nav.querySelectorAll("a")].map((a) => [a.textContent!.trim(), a.getAttribute("href")]);
    expect(links).toEqual([...NAV, ["Log in", "/auth"], ["Join", "/join"]]);
    const join = nav.querySelector("a[href='/join']")!;
    expect(join.className.split(" ")).toEqual(expect.arrayContaining(["twc-btn", "twc-btn--sm"]));
    expect(join.querySelector(".twc-arrow")).toBeNull(); // the canvas's header pill carries no arrow
    expect(screen.queryByRole("button", { name: "Open menu" })).toBeNull(); // one row that scrolls sideways, no menu
  });

  // Owner's decision, 2026-12-13: "the Nav bar is not functioning constantly. fix it. and use instrument serif for nav
  // menu items" (the typeface since 2026-12-19 the export's). On phones it scrolled away with the page (static below 1100px, 207px tall at 375px).
  const css = () => readFileSync(resolve(process.cwd(), "src/app/twc.css"), "utf8");
  const narrow = () => { const s = css(); const at = s.indexOf("@media (max-width: 1100px) {", s.indexOf("/* 1100px and below: one sticky row")); return s.slice(at, s.indexOf("\n}\n", at)); };

  it("sticks to the top on every width, as one compact row at 1100px and below", () => {
    const s = css();
    expect(s).toMatch(/\n\.twc-header \{ position: sticky; top: 0; z-index: 40;/);
    expect(s).not.toMatch(/\.twc-header \{[^}]*position: (?:static|relative)/); // no width turns the stickiness off
    const row = narrow();
    expect(row).toMatch(/\.twc-header__lockup \{ height: var\(--twc-header-lockup-narrow\); \}/);
    // The links stay one row and scroll sideways, never wrapping under the lockup.
    expect(row).toMatch(/\.twc-nav \{\s*flex-wrap: nowrap;[^}]*overflow-x: auto;/);
    expect(row).toMatch(/\.twc-nav > \* \{ flex: none; \}/);
    expect(row).toMatch(/\.twc-nav a:not\(\.twc-btn\) \{[^}]*min-height: var\(--twc-header-row\);/);
    expect(s).not.toMatch(/\.twc-nav a[^{]*\{[^}]*display: none/); // every link is in the row, phones included
  });

  // The Claude export's header (owner's request, 2026-12-19), over the Instrument Serif she chose on 2026-12-13.
  it("sets the menu items in Archivo at 14px, and the Join pill stays the canvas pill", () => {
    const s = css();
    expect(s).toMatch(/\.twc-nav a:not\(\.twc-btn\) \{[^}]*font: 400 14px\/1\.45 var\(--font-sans\);/);
    expect(s).toMatch(/\.twc-header--compact \.twc-nav a:not\(\.twc-btn\) \{ font-size: 13px; \}/);
    expect(s).not.toMatch(/\.twc-nav[^{]*\.twc-btn[^{]*\{[^}]*font-family/); // the pill keeps .twc-btn's Archivo
    renderWithQueries(<AppNav />, signedOut);
    const nav = screen.getByRole("navigation", { name: "Main" });
    const items = [...nav.querySelectorAll("a")].filter((a) => !a.classList.contains("twc-btn")).map((a) => a.textContent);
    expect(items).toEqual([...NAV.map(([label]) => label), "Log in"]);
  });

  // Owner's request, 2026-11-30: past the hero the sticky header shrinks to the three-star mark.
  it("shrinks to the three-star mark once the page's first section has scrolled under it, and back", () => {
    let heroBottom = 600;
    let fullHeight = 115; // the full header; the compact one measures 60
    const rect = (bottom: number, height: number) => ({ top: bottom - height, bottom, height, left: 0, right: 0, width: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.tagName === "HEADER") { const h = this.classList.contains("twc-header--compact") ? 60 : fullHeight; return rect(h, h); }
      if (this.dataset.testid === "hero") return rect(heroBottom, 500);
      return rect(0, 0);
    });
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => { cb(0); return 0; }); // runs at once, so nothing is left pending
    const scrollTo = (bottom: number) => { heroBottom = bottom; act(() => { fireEvent.scroll(window); }); };
    try {
      renderWithQueries(<><AppNav /><main id="main"><section data-testid="hero" /></main></>, signedOut);
      const header = screen.getByRole("banner");
      expect(header.className).toBe("twc-header");
      expect(header.querySelector("img.twc-header__mark")!.getAttribute("width")).toBe("168"); // the canvas's mark-ink
      scrollTo(100);
      expect(header.className).toContain("twc-header--compact");
      scrollTo(110); // under the full header's 115px, though the compact one is only 60px tall: stays compact
      expect(header.className).toContain("twc-header--compact");
      scrollTo(400);
      expect(header.className).toBe("twc-header twc-header--moved"); // full again, and it shows growing back
      // A narrow window's taller header (170px), compact, then widened to the desktop's 115px: the threshold follows.
      fullHeight = 170;
      act(() => { fireEvent(window, new Event("resize")); });
      scrollTo(160);
      expect(header.className).toContain("twc-header--compact");
      fullHeight = 115;
      act(() => { fireEvent(window, new Event("resize")); });
      expect(header.className).not.toContain("twc-header--compact");
    } finally {
      spy.mockRestore();
      raf.mockRestore();
    }
  });

  // The home page's main opens with an empty live region (AccountDeletedNotice): taken for the first section, it made
  // the home header compact from the start.
  it("skips an empty element before the first section, so the header opens full", () => {
    const rect = (bottom: number, height: number) => ({ top: bottom - height, bottom, height, left: 0, right: 0, width: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.tagName === "HEADER") return rect(72, 72);
      return this.dataset.testid === "hero" ? rect(600, 528) : rect(72, 0);
    });
    try {
      renderWithQueries(<><AppNav /><main id="main"><div role="status" /><section data-testid="hero" /></main></>, signedOut);
      expect(screen.getByRole("banner").className).toBe("twc-header");
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps the compact header's full height in the flow, on every width", () => {
    const css = readFileSync(resolve(process.cwd(), "src/app/twc.css"), "utf8");
    const block = css.slice(css.indexOf("@media (min-width: 1101px) {", css.indexOf("/* Compact header")));
    // The margin makes up the difference between the full and the compact height (sticky-header.test.ts checks both).
    expect(block).toMatch(/^@media \(min-width: 1101px\) \{[^@]*\.twc-header--compact \{ padding-block: var\(--twc-header-pad-compact\); margin-bottom: calc\(var\(--twc-header-full\) - var\(--twc-header-compact\)\);/);
    expect(css).toMatch(/\.twc-header__mark \{ display: none;[^}]*height: var\(--twc-header-mark\);/);
    const row = css.slice(css.indexOf("@media (max-width: 1100px) {", css.indexOf("/* 1100px and below: one sticky row")));
    expect(row).toMatch(/^@media \(max-width: 1100px\) \{[^@]*\.twc-header--compact \{ padding-block: var\(--twc-header-pad-compact-narrow\); margin-bottom: calc\(var\(--twc-header-full-narrow\) - var\(--twc-header-compact-narrow\)\);/);
    // The mark takes the lockup's place on every width, outside any media query.
    expect(css).toMatch(/\n\.twc-header--compact \.twc-header__lockup \{ display: none; \}\n\.twc-header--compact \.twc-header__mark \{ display: block;/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.twc-header::before \{ transition: none; \}/);
  });

  // Owner's request, 2026-12-19 (members and admins only before it): a visitor has a Directory page of her own.
  it("links the same six pages for everyone, in the canvas's order, the directory after Constellations", () => {
    const labels = (viewer: unknown) => {
      const { unmount } = renderWithQueries(<AppNav />, viewer ? [[["viewer"], viewer]] : []);
      const out = [...screen.getByRole("navigation", { name: "Main" }).querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]);
      unmount();
      return out;
    };
    for (const viewer of [undefined, signedOut[0][1], { signedIn: true, member: false, admin: false }, { signedIn: true, member: true, admin: false }, { signedIn: true, member: false, admin: true }])
      expect(labels(viewer).slice(0, 6)).toEqual([["Constellations", "/constellations"], ["Directory", "/directory"], ["Events", "/events"],
        ["Leadership", "/leadership"], ["Membership", "/membership"], ["Partner", "/partnerships"]]);
  });

  it("offers a signed-in visitor their account instead of Log in and Join", () => {
    renderWithQueries(<AppNav />, [[["viewer"], { signedIn: true, member: true, admin: false }]]);
    expect(screen.queryByRole("link", { name: "Log in" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Join" })).toBeNull();
    expect(screen.getByRole("link", { name: "Account" }).getAttribute("href")).toBe("/account");
  });
});

// Pre-launch: the form pages (and sign-in, where /join leads) carry the site's nav and footer, their links loading from
// the server so the PIN still stands (owner's decision, 2026-12-13: before it, the header showed the name only).
describe("bare chrome", () => {
  it("AppNav is the full nav, its links loading from the server, and never asks who is looking", () => {
    const { queryClient } = renderWithQueries(<AppNav bare />);
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect([...nav.querySelectorAll("a")].map((a) => [a.textContent!.trim(), a.getAttribute("href")])).toEqual([
      ["Constellations", "/constellations"], ["Directory", "/directory"], ["Events", "/events"], ["Leadership", "/leadership"], ["Membership", "/membership"],
      ["Partner", "/partnerships"], ["Log in", "/auth"], ["Join", "/join"],
    ]);
    expect(screen.getByRole("link", { name: "The Women’s Collective home" }).getAttribute("href")).toBe("/");
    const asked = queryClient.getQueryState(["viewer"]);
    expect(asked?.fetchStatus ?? "idle").toBe("idle"); // the PIN may leave that function shut
    expect(asked?.dataUpdatedAt ?? 0).toBe(0);
    // The stubbed Link draws a plain <a href> too, so the source says which: every link a plain one but the Join pill,
    // whose /join the PIN leaves open.
    const src = readFileSync(resolve(process.cwd(), "src/app/layout/AppLayout.tsx"), "utf8");
    const site = src.slice(src.indexOf("function SiteNav"), src.indexOf("// The canvas's \"The Collective\" column"));
    expect(site.match(/plain\s*\?\s*(?:\(\s*)?<(?:a|NavAnchor|ButtonAnchor) /g)).toHaveLength(4); // home, the links, Account, Log in
    expect(site).toContain("enabled: !plain");
    expect(src).toContain("return <SiteNav plain={bare && previewOn()} />;");
  });
  it("marks the page it is on, though no router draws its links", () => {
    for (const [path, name] of [["/partnerships", "Partner"], ["/auth", "Log in"]] as const) {
      window.history.replaceState(null, "", path);
      renderWithQueries(<AppNav bare />);
      const nav = screen.getByRole("navigation", { name: "Main" });
      expect([...nav.querySelectorAll("[aria-current=page]")].map((a) => a.textContent), path).toEqual([name]);
      cleanup();
    }
    window.history.replaceState(null, "", "/");
  });
  it("/join draws the site's nav with every link (owner's decision, 2026-12-13)", () => {
    const Page = component(Join);
    renderWithQueries(<Page />);
    const links = [...screen.getByRole("navigation", { name: "Main" }).querySelectorAll("a")].map((a) => a.textContent!.trim());
    expect(links).toEqual(["Constellations", "Directory", "Events", "Leadership", "Membership", "Partner", "Log in", "Join"]);
  });
  it("AppFooter is the site footer, its links loading from the server (a router Link would pass the PIN)", () => {
    // Each Instagram icon's gradient has an id of its own in every render, so they are compared by their order.
    const html = (footer: React.ReactElement) => {
      const { container } = render(footer);
      const ids = [...container.querySelectorAll("radialGradient")].map((g) => g.id);
      return ids.reduce((all, id, i) => all.replaceAll(`"${id}"`, `"ig-${i}"`).replaceAll(`url(#${id})`, `url(#ig-${i})`), container.innerHTML);
    };
    const bare = html(<AppFooter bare />);
    cleanup();
    expect(bare).toBe(html(<AppFooter />)); // the stubbed Link draws a plain <a href>
    const src = readFileSync(resolve(process.cwd(), "src/app/layout/AppLayout.tsx"), "utf8");
    const footer = src.slice(src.indexOf("export function AppFooter"));
    // The router's own only once the PIN is off: the site's pages, and each constellation's application.
    expect(footer.match(/<Link/g)).toHaveLength(2);
    expect(footer).toMatch(/\(plain\s*\? <a key=\{short\} href=\{`\/join\?area=\$\{areaOf\(short\)\}`\}>/);
    expect(footer).toContain(`: ${CONSTELLATION_LINK}`);
    expect(footer).toContain("plain ? <a key={to} href={to}>{label}</a> : <Link");
    expect(footer).toContain("const plain = bare && previewOn();");
  });
  // Launch is unsetting SITE_PIN and a restart: the server says the preview is over, and the same build draws the site.
  it("once the server says the PIN is off, AppNav bare is the full nav", () => {
    rememberPreview(false);
    try {
      renderWithQueries(<AppNav bare />, [[["viewer"], { signedIn: false, member: false, admin: false }]]);
      expect(screen.getByRole("navigation", { name: "Main" })).toBeTruthy();
      expect(screen.getByRole("link", { name: "Log in" })).toBeTruthy();
    } finally {
      rememberPreview(undefined);
    }
  });
  it("every page shell draws the one footer", () => {
    for (const f of ["src/app/layout/AppShell.tsx", "src/features/account/AirShell.tsx", "src/app/layout/StatusPages.tsx", "src/app/auth-ui.tsx"])
      expect(readFileSync(resolve(process.cwd(), f), "utf8"), f).toMatch(/<AppFooter\b/);
  });
  it.each(["join", "join_.thanks", "review", "contact", "partnerships", "events_.propose", "events_.host", "spotlight", "f.$slug", "f.$slug_.thanks"])("src/routes/%s.tsx uses only the bare chrome", (f) => {
    const src = readFileSync(resolve(process.cwd(), `src/routes/${f}.tsx`), "utf8");
    expect(src).not.toMatch(/<AppNav \/>|<AppFooter \/>|<StatusPage (?!bare)|<Link to="\/"/);
  });
});

describe("AppFooter", () => {
  const REMOVED = ["/privacy", "/terms", "/code-of-conduct"];
  it("the router has no legal routes, so they 404", () => {
    const tree = readFileSync(resolve(process.cwd(), "src/routeTree.gen.ts"), "utf8");
    expect(tree).toMatch(/path: '\/about'/);
    for (const path of REMOVED) expect(tree).not.toContain(`path: '${path}'`);
  });

  it("links each constellation to its own application, and gives the club's email", () => {
    render(<AppFooter />);
    const each = within(screen.getByRole("navigation", { name: "Join a constellation" })).getAllByRole("link");
    expect(each.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["North Brooklyn Women Collective", "/join?area=north-brooklyn"],
      ["Western Queens Women’s Collective", "/join?area=queens"],
      ["Brownstone Brooklyn Women’s Collective", "/join?area=brownstone-brooklyn"],
      ["Uptown Manhattan Women’s Collective", "/join?area=uptown-manhattan"],
      ["Downtown Manhattan Women’s Collective", "/join?area=downtown-manhattan"],
    ]);
    expect(screen.getByRole("link", { name: "info@thewomenscollective.club" }).getAttribute("href")).toBe("mailto:info@thewomenscollective.club");
  });

  it("links the club's three Instagram accounts, each in a new tab and named for Instagram and the account", () => {
    const instagramLogo = render(<Icon name="instagram" />).container.querySelector("path")!.getAttribute("d");
    render(<AppFooter />);
    const ig = within(screen.getByRole("navigation", { name: "Instagram" })).getAllByRole("link");
    expect(ig.map((a) => [a.getAttribute("aria-label"), a.textContent, a.getAttribute("href")])).toEqual([
      ["Instagram: The Women’s Collective", "The Women’s Collective", "https://www.instagram.com/thewomenscollective.club"],
      ["Instagram: North Brooklyn", "North Brooklyn", "https://www.instagram.com/northbrooklynwomenscollective"],
      ["Instagram: Western Queens", "Western Queens", "https://www.instagram.com/westernqueenswomenscollective"],
    ]);
    for (const a of ig) {
      expect(a.querySelector("svg[aria-hidden] path")?.getAttribute("d")).toBe(instagramLogo); // the logo, owner's request, 2026-12-17
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    }
    expect(screen.getByRole("link", { name: "Instagram: North Brooklyn" })).toBe(ig[1]);
  });

  it("draws the three Instagram icons in Instagram's colours, each from its own gradient", () => {
    const { container } = render(<AppFooter />);
    const icons = [...container.querySelectorAll(".twc-footer__ig a svg")];
    const ids = icons.map((svg) => svg.querySelector("radialGradient")!.id);
    expect(new Set(ids).size).toBe(3); // one id shared by the three would leave two of them on the first one's gradient
    expect(icons.map((svg) => svg.querySelector("path")!.getAttribute("stroke"))).toEqual(ids.map((id) => `url(#${id})`));
    const plain = render(<Icon name="instagram" />).container; // anywhere else it stays in the text's colour
    expect(plain.querySelector("svg")!.getAttribute("stroke")).toBe("currentColor");
    expect(plain.querySelector("radialGradient")).toBeNull();
    expect(plain.querySelector("path")!.hasAttribute("stroke")).toBe(false);
  });

  it("names the Google data page for a member, not the admin tool (owner's decision, 2026-12-16, UX audit GLB-03)", () => {
    render(<AppFooter />);
    expect(screen.getByRole("link", { name: "How we use Google data" }).getAttribute("href")).toBe("/google-data");
    expect(screen.queryByText(/admin Mail/)).toBeNull();
  });

  it("carries no legal links while the legal pages are removed", () => {
    render(<AppFooter />);
    expect(screen.queryByRole("navigation", { name: "Legal" })).toBeNull();
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href")).filter((h) => REMOVED.includes(h ?? ""))).toEqual([]);
  });

  for (const [path, route] of Object.entries(live)) {
    it(`${path} links none of the removed legal pages`, () => {
      const Page = component(route);
      const { container } = renderWithQueries(<Page />, seed);
      const hrefs = [...container.querySelectorAll("a")].map((a) => (a.getAttribute("href") ?? "").split("#")[0]);
      expect(hrefs.filter((h) => REMOVED.includes(h))).toEqual([]);
    });
  }
});

describe("AppPage", () => {
  it("hosts the decorative ImageTrail (shown for a fine, hovering pointer)", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("pointer: fine"), media: query, onchange: null,
      addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
    }));
    try {
      render(<AppPage><p>Body</p></AppPage>);
      await act(async () => {});
      expect(document.querySelector(".image-trail img")).not.toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("account-access pages use the site chrome", () => {
  // AuthFrame is AppPage → AppNav → main → AppFooter, so they get the skip link and the trail from AppPage.
  it("AuthFrame wraps AppPage, AppNav and AppFooter", () => {
    expect(readFileSync(resolve(process.cwd(), "src/app/auth-ui.tsx"), "utf8")).toMatch(/<AppPage>\s*<AppNav bare \/>[\s\S]*<AppFooter bare \/>\s*<\/AppPage>/);
  });
  it("AuthFrame closes its main on the Star dictionary, so every sign-in page ends as the Claude export's pages do (owner's request, 2026-12-19)", () => {
    expect(readFileSync(resolve(process.cwd(), "src/app/auth-ui.tsx"), "utf8")).toMatch(/<StarDictionary \/>\s*<\/main>/);
  });
  it.each(["src/routes/auth.tsx", "src/routes/reset-password.tsx", "src/routes/verified.tsx"])("%s renders in AuthFrame, not its own trail", (file) => {
    const source = readFileSync(resolve(process.cwd(), file), "utf8");
    expect(source).toMatch(/<AuthFrame>/);
    expect(source).not.toMatch(/\bImageTrail\b/);
  });
});

describe("robots.txt", () => {
  const robots = () => readFileSync(resolve(process.cwd(), "src/server/site-text/robots.txt"), "utf8");
  const rules = () => robots().split("\n").map((l) => l.replace(/#.*/, "").trim()).filter(Boolean);
  const values = (field: string) => rules().filter((l) => l.startsWith(`${field}:`)).map((l) => l.slice(field.length + 1).trim());

  it("disallows the API, server functions and the private media buckets; the showcase 404s in production instead", () => {
    expect(values("Disallow").sort()).toEqual(["/_serverFn/", "/api/", "/media/avatars/", "/media/feed/"]);
    expect(values("Allow")).toEqual(["/"]);
  });

  it("keeps public portraits, neighborhood logos and the signed-in pages' noindex header reachable", () => {
    // A Disallow would hide the signed-in pages' X-Robots-Tag: noindex (security-headers.ts) from crawlers.
    // The same holds for the personal links' pages, /review and /spotlight, which answer the header themselves.
    for (const path of ["/media/public/", "/media/neighborhood-logos/", "/account", "/directory", "/feed", "/admin", "/review", "/spotlight"]) {
      expect(values("Disallow").some((d) => path.startsWith(d))).toBe(false);
    }
  });

  it("names every search and answer crawler in the one group with *, so they share its rules", () => {
    // RFC 9309: a crawler follows only the group that names it, so a separate group would lose *'s Disallows.
    const lines = rules();
    const firstRule = lines.findIndex((l) => !l.startsWith("User-agent:"));
    expect(lines.slice(firstRule).some((l) => l.startsWith("User-agent:"))).toBe(false);
    expect(values("User-agent")).toEqual([
      "*", "Googlebot", "Bingbot", "GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-User", "Claude-SearchBot",
      "PerplexityBot", "Perplexity-User", "Google-Extended", "Applebot-Extended",
    ]);
  });
});

// The owner's rule (2026-11-24, 2026-11-26): every join button is JoinButton, the canvas's ink pill, to /join; since the
// Tiers spec (§6, 2026-12-07) a constellation's button carries its area and a pricing column's its plan, and nothing else.
describe("join buttons", () => {
  const signedOut: [unknown[], unknown][] = [[["viewer"], { signedIn: false, member: false, admin: false }], [["public-profiles"], []], [["events"], []]];
  // "Apply to lead it", "Apply to be an ambassador" and "Apply for this seat" ask for leaders, not members.
  const joinish = /\bjoin\b|\bappl(y|ication)\b(?! (to lead|to be an ambassador|for this seat))|introduce yourself/i;
  const check = (container: HTMLElement) => {
    const buttons = [...container.querySelectorAll<HTMLAnchorElement>("a.twc-btn, a.sb-pill")]
      // An ambassador's application ("Apply to lead it", "Apply to be an ambassador") goes to /contact: it is no join.
      .filter((a) => (a.getAttribute("href") ?? "").startsWith("/join") || (joinish.test(a.textContent ?? "") && a.getAttribute("href") !== "/contact"));
    const JOIN = new RegExp(`^/join(\\?(area=(${AREAS.map((a) => a.id).join("|")})|plan=(member|business)))?$`);
    for (const a of buttons) {
      expect(a.getAttribute("href")).toMatch(JOIN);
      expect(a.className.split(" ")).toEqual(expect.arrayContaining(JOIN_CLASS.split(" ")));
    }
    // No join link anywhere on a public page carries anything else or another path.
    for (const a of container.querySelectorAll("a[href^='/join']")) expect(a.getAttribute("href")).toMatch(JOIN);
    return buttons.length;
  };

  it.each([["/", Home], ["/about", About], ["/faq", Faq], ["/fellowship", Fellowship], ["/membership", Membership], ["/constellations", Constellations]] as const)(
    "%s: every join button is JoinButton", (_path, route) => {
      const Page = component(route);
      const { container } = renderWithQueries(<Page />, signedOut);
      expect(check(container)).toBeGreaterThan(1); // the nav's Join plus the page's own
    });

  // Pages the DOM test can't render cheaply (loaders, params) are held by their source: a join pill is JoinButton.
  it("no source draws its own join pill or sends a CTA to /join with an area", () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? (e.name === "_authenticated" ? [] : files(join(dir, e.name))) : e.name.endsWith(".tsx") && !e.name.includes(".test.") ? [join(dir, e.name)] : []);
    const root = process.cwd();
    for (const f of [...files(resolve(root, "src/routes")), ...files(resolve(root, "src/app/layout"))]) {
      // The footer's five constellations are the one exception (owner's request, 2026-12-19).
      const src = readFileSync(f, "utf8").replace(f.endsWith("AppLayout.tsx") ? CONSTELLATION_LINK : "", "");
      expect.soft(src, f).not.toMatch(/<Link[^>]*to="\/join"[^>]*className=[^>]*(twc-btn|Pill|pill)/);
      expect.soft(src, f).not.toMatch(/to="\/join"[^>]*search=/);
    }
  });
});
