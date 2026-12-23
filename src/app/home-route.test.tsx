// @vitest-environment jsdom
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi, onTestFinished } from "vitest";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { currentDraw, DRAW_MS, drawnMembers, stripMembers } from "@/app/canvas/strip";
import { hoursOf, programCard, programRow } from "@/app/canvas/program";
import type { CalEvent } from "@/features/cal/types";
import type { RosterMember } from "@/features/roster/queries";
import { renderWithQueries } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";
import { fake } from "@/test/fake-fns";

vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/roster/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/member-count/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route } from "@/routes/index";
import { rememberSiteUrl } from "@/app/site-url";

afterEach(() => rememberSiteUrl(undefined)); // the origin the router hands a page (APP_URL), set per test

const Page = Route.options.component as React.ComponentType;
afterEach(() => {
  cleanup();
  fake.reset();
});

// Invented people: the real roster never enters this public repository (see the last test).
const person = (name: string, hood: string, constellation: RosterMember["constellation"], extra: Partial<RosterMember> = {}): RosterMember =>
  ({ name, hood, constellation, photo: `/media/roster/${name.toLowerCase().replace(/ /g, "-")}.webp`, ...extra });
const ROSTER = {
  members: [
    person("Ada Example", "Greenpoint", "NB", { role: "Potter", business: "Clay Co" }),
    person("Bea Sample", "Greenpoint", "NB"),
    person("Cy Placeholder", "Williamsburg", "NB", { role: "Florist" }),
    person("Dee Fixture", "Astoria", "WQ", { role: "Baker" }),
  ],
  leads: { WQ: "Eve Testcase" },
};
const withRoster = (roster: unknown) => [[["roster"], roster]] as [readonly unknown[], unknown][];
const bandsOf = (container: HTMLElement) => [...container.querySelectorAll<HTMLDetailsElement>("details.twc-cband")];
const subLabels = (svg: Element) => [...svg.querySelectorAll("text.sc-sub")].map((t) => t.textContent);

describe("/ (home): members come only from the roster", () => {
  it("has no loader, and asks only the roster for members (never the directory)", async () => {
    expect(Route.options.loader).toBeUndefined();
    renderWithQueries(<Page />);
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(fake.calls).toContainEqual(["rosterFn"]);
    expect(fake.calls).not.toContainEqual(["directoryFn"]);
  });

  it("an empty roster: no portraits; all five bands open with their charts and no card row or placeholder lead", () => {
    const { container } = renderWithQueries(<Page />, withRoster({ members: [], leads: {} }));
    expect(container.querySelector(".twc-members .twc-pf-card")).toBeNull();
    expect(container.querySelectorAll(".sc-pick")).toHaveLength(0);
    const bands = bandsOf(container);
    for (const d of bands) {
      expect(d.className).not.toContain("twc-cband--frozen");
      expect(d.querySelector(".twc-cband__st")!.textContent).toMatch(/^Live/);
      const svg = d.querySelector("svg.twc-starchart")!;
      expect(subLabels(svg)).toEqual([]);
      expect(svg.querySelectorAll(".sc-open, .sc-mem, .sc-tie")).toHaveLength(0); // hubs, route and names only
      expect(svg.querySelectorAll(".sc-hub").length).toBeGreaterThan(2);
      expect(svg.getAttribute("aria-label")).not.toMatch(/members?$/);
      expect(d.querySelector(".twc-pf, .twc-pf-card")).toBeNull();
      expect(within(d).getByRole("link", { name: /^Join / })).toBeTruthy();
    }
    expect(bands[0].querySelector(".twc-cband__facts")!.textContent).not.toMatch(/Led by/); // no placeholder lead
  });

  it("while the roster loads: no open-seat cards or placeholder lead on North Brooklyn, and no cards in the other bands", () => {
    const { container } = renderWithQueries(<Page />);
    const [nb, ...others] = bandsOf(container);
    expect(nb.querySelector(".twc-pf")).toBeNull();
    expect(nb.querySelector(".twc-cband__facts")!.textContent).not.toMatch(/Led by/);
    for (const d of others) expect(d.querySelector(".twc-pf-card")).toBeNull();
  });

  it("a roster: one star per member in her neighborhood, counts only of the roster's members, her card has her photo and name", () => {
    const { container } = renderWithQueries(<Page />, withRoster(ROSTER));
    const [nb, wq, sb] = bandsOf(container);
    const nbChart = nb.querySelector("svg.twc-starchart")!;
    expect([...nbChart.querySelectorAll("g.sc-pick")].map((p) => p.querySelector("title")!.textContent).sort()).toEqual(
      ["Ada Example · Potter · Clay Co, Greenpoint", "Bea Sample, Greenpoint", "Cy Placeholder · Florist, Williamsburg"]);
    expect(nbChart.querySelectorAll("path.sc-mem.sc-named")).toHaveLength(3);
    // Greenpoint 2, Williamsburg 1; Bushwick (nobody there, and North Brooklyn is live) keeps just its hub: no seat, no line.
    expect(subLabels(nbChart)).toEqual(["2 members", "1 member"]);
    expect(nbChart.querySelectorAll("path.sc-open")).toHaveLength(0);
    expect(nbChart.getAttribute("aria-label")).toBe("North Brooklyn constellation: Greenpoint, Williamsburg, Bushwick, 3 members");
    // All five bands are live: Western Queens draws its roster member, and the empty bands still draw their charts.
    expect(wq.querySelector("svg.twc-starchart, .twc-pf-card, a, button")).not.toBeNull();
    expect(wq.querySelector(".twc-cband__st")!.textContent).toBe("Live");
    const wqChart = wq.querySelector("svg.twc-starchart")!;
    expect(wqChart.querySelectorAll("path.sc-mem")).toHaveLength(1);
    expect(wqChart.getAttribute("aria-label")).toBe("Western Queens constellation: Astoria, Long Island City, Hunters Point, Sunnyside, Woodside, Jackson Heights, 1 member");
    expect(sb.querySelector("svg.twc-starchart")).not.toBeNull();
    expect(sb.querySelectorAll("path.sc-mem")).toHaveLength(0);

    const cards = [...nb.querySelectorAll(".twc-pf-card:not(.is-open)")];
    // The row's order is the draw's (strip.ts), so each card is found by her name.
    expect(cards.map((c) => c.querySelector("img")!.getAttribute("alt")).sort()).toEqual(["Ada Example", "Bea Sample", "Cy Placeholder"]);
    const ada = cards.find((c) => c.querySelector("img")!.getAttribute("alt") === "Ada Example")!;
    expect(ada.querySelector("img")!.getAttribute("src")).toBe("/media/roster/ada-example.webp");
    expect(ada.textContent).toMatch(/^AdaExample\d\dPotterClay CoGreenpointPLEIADESNORTH BROOKLYN$/);
    expect(nb.querySelector(".twc-cband__facts")!.textContent).toBe("StatusLive · Founding 50★ Neighborhood ✦ Member");
  });

  it("North Brooklyn's band shows the member count when the server has it; the other bands' status never does", () => {
    const { container } = renderWithQueries(<Page />, [...withRoster(ROSTER), [["member-count"], 247]]);
    const [nb, ...others] = bandsOf(container);
    expect(nb.querySelector(".twc-cband__st")!.textContent).toBe("Live · Founding 50 · 247 members");
    expect(nb.querySelector(".twc-cband__facts")!.textContent).toBe("StatusLive · Founding 50 · 247 members★ Neighborhood ✦ Member");
    for (const d of others) expect(d.querySelector(".twc-cband__st")!.textContent).toBe("Live");
  });

  it("a card shows no founding sign, carries industry only as the roster sends it, and Log in for more only for a signed-out visitor", () => {
    const roster = { ...ROSTER, members: ROSTER.members.map((m) => (m.name === "Ada Example" ? { ...m, founding: true, industry: "Arts" } : m)) };
    const cardsFor = (signedIn: boolean) => {
      const { container, unmount } = renderWithQueries(<Page />, [...withRoster(roster), [["viewer"], { signedIn, member: signedIn, admin: false }]]);
      const seen = [...bandsOf(container)[0].querySelectorAll(".twc-pf-card:not(.is-open)")]
        .sort((a, b) => a.querySelector("img")!.alt.localeCompare(b.querySelector("img")!.alt)) // the row's order is the draw's
        .map((c) => [c.querySelectorAll(".ui-fsign").length + [...c.querySelectorAll(".sr-only")].filter((e) => e.textContent === "Founding member").length, c.querySelector(".twc-pf-card__ind")?.textContent, c.querySelector(".twc-pf-card__login")?.getAttribute("href")]);
      unmount();
      return seen;
    };
    expect(cardsFor(false)).toEqual([[0, "Arts", "/auth"], [0, undefined, "/auth"], [0, undefined, "/auth"]]);
    expect(cardsFor(true)[0]).toEqual([0, "Arts", undefined]);
  });

  it("hovering a member's star lights her card, and her card lights her star", () => {
    const { container } = renderWithQueries(<Page />, withRoster(ROSTER));
    const nb = bandsOf(container)[0];
    const star = nb.querySelector<SVGGElement>("g.sc-pick")!, id = star.dataset.m!;
    fireEvent.mouseOver(star.querySelector("circle")!);
    expect(nb.querySelector(`.twc-pf-card[data-m="${id}"]`)!.classList.contains("is-hl")).toBe(true);
    const other = nb.querySelector<HTMLElement>(`.twc-pf-card:not(.is-open):not([data-m="${id}"])`)!;
    fireEvent.mouseOver(other);
    expect(star.querySelector("path")!.classList.contains("is-hl")).toBe(false);
    expect(nb.querySelector(`g.sc-pick[data-m="${other.dataset.m}"] path`)!.classList.contains("is-hl")).toBe(true);
  });

  it("each star is a keyboard button: Enter shows her card", () => {
    renderWithQueries(<Page />, withRoster(ROSTER));
    const star = screen.getByRole("button", { name: "Cy Placeholder · Florist, Williamsburg: show her card" });
    expect(star.getAttribute("tabindex")).toBe("0");
    fireEvent.keyDown(star, { key: "Enter" });
    const card = screen.getByRole("region", { name: "North Brooklyn member profiles" }).querySelector(`[data-m="${star.dataset.m}"]`)!;
    expect(card.classList.contains("is-hl")).toBe(true);
  });

  it("all five bands are live: each has its Join link, cue and body, and North Brooklyn has its own words", () => {
    const { container } = renderWithQueries(<Page />, withRoster(ROSTER));
    const bands = bandsOf(container);
    expect(bands.map((d) => d.querySelector(".twc-cband__st")!.textContent)).toEqual(["Live · Founding 50", "Live", "Live", "Live", "Live"]);
    for (const d of bands) {
      expect(d.className).not.toContain("twc-cband--frozen");
      expect(within(d).getByRole("link", { name: /^Join / })).toBeTruthy();
      expect(d.querySelector("summary .twc-cband__cue[aria-hidden]")).toBeTruthy();
      expect(d.querySelector("p.body")!.textContent).not.toBe("");
    }
    const nb = bands[0];
    expect(nb.querySelector(".twc-cband__head")!.textContent).toBe("The women behind the Collective");
    expect(nb.querySelector("p.body")!.textContent).toBe("A constellation of talent, ambition, and local connections. Meet the women shaping our community.");
  });

  it("the profile slider is keyboard reachable, with labelled previous and next buttons; bands with no cards have none", () => {
    renderWithQueries(<Page />, withRoster(ROSTER));
    const region = screen.getByRole("region", { name: "North Brooklyn member profiles" });
    expect(region.tabIndex).toBe(0);
    const turns = bandsOf(document.body).map((d) => ["Previous profiles", "Next profiles"].map((name) => within(d as HTMLElement).queryAllByRole("button", { name }).length));
    // North Brooklyn and Western Queens have members (so a slider with arrows); the three with no roster member yet have none.
    expect(turns).toEqual([[1, 1], [1, 1], [0, 0], [0, 0], [0, 0]]);
  });

  // Owner's request, 2026-12-19: the bands' own cards here too.
  it("the members' section shows the bands' member card for each, in a row with arrows, over the directory link", () => {
    const { container } = renderWithQueries(<Page />, [...withRoster(ROSTER), [["viewer"], { signedIn: false, member: false, admin: false }]]);
    const section = screen.getByRole("heading", { name: "The women behind the collective", level: 2 }).closest("section")!;
    const row = within(section).getByRole("region", { name: "Members of the collective" });
    const cards = [...row.querySelectorAll(".twc-pf-card")];
    expect(cards.map((c) => c.querySelector("img")!.getAttribute("alt")).sort()).toEqual(ROSTER.members.map((m) => m.name));
    const ada = cards.find((c) => c.textContent!.startsWith("Ada"))!;
    expect(ada.textContent).toMatch(/^AdaExample0\dPotterClay CoGreenpointLog in for more about Ada ExamplePLEIADESNORTH BROOKLYN$/);
    // Owner's request, 2026-12-24: each card carries her own constellation's seal, said once by name.
    const seals = cards.map((c) => [c.querySelector("img")!.getAttribute("alt"), within(c as HTMLElement).getByRole("img", { name: /constellation$/ }).getAttribute("aria-label")]);
    const star = { NB: "Pleiades, the North Brooklyn constellation", WQ: "Lyra, the Western Queens constellation" } as Record<string, string>;
    expect(seals.sort()).toEqual(ROSTER.members.map((m) => [m.name, star[m.constellation]]).sort());
    expect(row.querySelector("h1, h2, h3, h4")).toBeNull(); // the cards come before the section's heading
    for (const name of ["Previous profiles", "Next profiles"]) expect(within(section).getByRole("button", { name })).toBeTruthy();
    expect(within(section).getAllByRole("link", { name: /Open the directory/ }).map((a) => a.getAttribute("href"))).toEqual(["/directory"]);
    expect(container.textContent).not.toMatch(/demo/i);
  });

  it("a band's members are all kept, in an order that is the same for everyone and changes with each draw", () => {
    const band = Array.from({ length: 12 }, (_, i) => person(`Nb ${i}`, "Greenpoint", "NB"));
    const now = Math.floor(Date.UTC(2026, 11, 19, 9) / DRAW_MS);
    const order = (draw: number) => drawnMembers(band, draw).map((m) => m.name);
    expect([...order(now)].sort()).toEqual(band.map((m) => m.name).sort());
    expect(order(now)).toEqual(order(now));
    expect(order(now + 1)).not.toEqual(order(now));
  });

  it("draws eight members, both areas in turn, the same for everyone until the next four hours, and everybody in time", () => {
    const many = [...Array.from({ length: 20 }, (_, i) => person(`Nb ${i}`, "Greenpoint", "NB")), ...Array.from({ length: 12 }, (_, i) => person(`Wq ${i}`, "Astoria", "WQ"))];
    const names = (draw: number, from = many) => stripMembers(from, draw).map((m) => m.name);
    const now = Math.floor(Date.UTC(2026, 11, 19, 9) / DRAW_MS);
    expect(names(now)).toHaveLength(8);
    expect(stripMembers(many, now).map((m) => m.constellation)).toEqual(["NB", "WQ", "NB", "WQ", "NB", "WQ", "NB", "WQ"]);
    expect(new Set(names(now)).size).toBe(8);
    expect(names(now)).toEqual(names(now));
    const week = Array.from({ length: 42 }, (_, i) => names(now + i));
    for (let i = 1; i < week.length; i++) expect([...week[i]].sort()).not.toEqual([...week[i - 1]].sort());
    expect(new Set(week.flat()).size).toBe(many.length);

    vi.useFakeTimers({ now: Date.UTC(2026, 11, 19, 8) });
    try {
      const first = currentDraw();
      vi.setSystemTime(Date.UTC(2026, 11, 19, 11, 59));
      expect(currentDraw()).toBe(first);
      vi.setSystemTime(Date.UTC(2026, 11, 19, 12));
      expect(currentDraw()).toBe(first + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the strip leaves out the founder, who is named as North Brooklyn's lead", () => {
    renderWithQueries(<Page />, withRoster({ ...ROSTER, members: [person("Fay Founder", "Greenpoint", "NB", { founder: true }), ...ROSTER.members] }));
    const strip = screen.getByRole("heading", { name: "The women behind the collective", level: 2 }).closest("section")!;
    expect(strip.textContent).not.toMatch(/Fay Founder/);
  });

  // Owner's prototype, 2026-12-16: the section is there for everyone; a visitor's roster names no member.
  it.each([["a visitor's roster", [{ name: "Fay Founder", constellation: "NB", hood: "", photo: "", founder: true }]], ["an empty roster", []], ["no roster yet", null]])(
    "%s: the section still shows, with the group photo and no portraits", (_case, members) => {
      renderWithQueries(<Page />, members ? withRoster({ members, leads: {} }) : undefined);
      const section = screen.getByRole("heading", { name: "The women behind the collective", level: 2 }).closest("section")!;
      expect(within(section).getAllByRole("img").map((i) => i.getAttribute("alt"))).toEqual(["Members of the Collective together in the garden at Milk & Roses under string lights"]);
      expect(section.querySelector(".twc-pf-card")).toBeNull();
      expect(section.textContent).not.toMatch(/Fay Founder/);
      expect(section.querySelector("figure figcaption")!.textContent).toBe("Milk & Roses Event, April 26");
      expect(within(section).getByRole("link", { name: /Open the directory/ }).getAttribute("href")).toBe("/directory");
    });

  it("members see the portraits in place of the group photo", () => {
    renderWithQueries(<Page />, withRoster(ROSTER));
    expect(screen.queryByAltText(/Milk & Roses/)).toBeNull();
  });

  it("no real member's name is in the source: the roster lives only on the server", () => {
    // Checked wherever a roster folder is at hand (a dev data dir); the repository itself must never hold one.
    const files = [process.env.DATA_DIR, "data", ".dev-data"].filter(Boolean).map((d) => join(d!, "roster", "roster.json")).filter((f) => existsSync(f));
    const stored = files.flatMap((f) => {
      const r = JSON.parse(readFileSync(f, "utf8")) as { members?: { name: string; founder?: boolean }[]; leads?: Record<string, string> };
      const founders = (r.members ?? []).filter((m) => m.founder).map((m) => m.name);
      return [...(r.members ?? []).filter((m) => !m.founder).map((m) => m.name), ...Object.values(r.leads ?? {}).filter((n) => !founders.includes(n))];
    });
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : /\.(tsx?|css|json|md)$/.test(n) ? [p] : []; });
    const source = walk("src").map((p) => readFileSync(p, "utf8")).join("\n");
    for (const name of stored) expect(source.includes(name), name).toBe(false);
    expect(existsSync(join("src", "roster.json")) || existsSync(join("public", "roster"))).toBe(false);
  });
});

describe("/ (home) structure", () => {
  it("never skips a heading level, with one h1", () => {
    renderWithQueries(<Page />);
    expectNoSkippedHeadings();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("describes the collective as an Organization and WebSite, with absolute URLs and the club's Instagram as its one sameAs", () => {
    rememberSiteUrl("https://example.com/");
    try {
      const { scripts } = (Route.options.head as () => { scripts: { type: string; children: string }[] })();
      expect(scripts).toHaveLength(1);
      expect(scripts[0].type).toBe("application/ld+json");
      const graph = JSON.parse(scripts[0].children)["@graph"];
      expect(graph.map((n: { "@type": string }) => n["@type"])).toEqual(["Organization", "WebSite"]);
      expect(graph[0]).toMatchObject({ name: "The Women’s Collective", url: "https://example.com/", logo: "https://example.com/apple-touch-icon.png" });
      expect(graph[0].sameAs).toEqual(["https://www.instagram.com/thewomenscollective.club"]);
      expect(graph[1].url).toBe("https://example.com/");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("has no structured data without a site URL", () => {
    rememberSiteUrl("");
    try {
      expect((Route.options.head as () => { scripts: unknown[] })().scripts).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("is indexable: no noindex", () => {
    const { meta } = (Route.options.head as () => { meta: Record<string, string>[] })();
    expect(meta.find((m) => m.name === "robots")).toBeUndefined();
  });

  it("five constellation bands, as closed native details: all five are live and open to join", () => {
    renderWithQueries(<Page />);
    const section = screen.getByRole("heading", { name: "Five constellations", level: 2 }).closest("section")!;
    const bands = [...section.querySelectorAll("details.twc-cband")] as HTMLDetailsElement[];
    expect(bands.map((d) => d.querySelector(".twc-cband__name")!.textContent)).toEqual(
      ["North Brooklyn Women Collective", "Western Queens Women’s Collective", "Brownstone Brooklyn Women’s Collective", "Uptown Manhattan Women’s Collective", "Downtown Manhattan Women’s Collective"]);
    expect(bands.map((d) => d.querySelector(".twc-cband__st")!.textContent)).toEqual(
      ["Live · Founding 50", "Live", "Live", "Live", "Live"]);
    expect(bands.every((d) => !d.open)).toBe(true);
    // "Join <constellation>" opens the join flow with that constellation chosen (Tiers spec §6).
    const areas = ["north-brooklyn", "queens", "brownstone-brooklyn", "uptown-manhattan", "downtown-manhattan"];
    const names = ["North Brooklyn", "Western Queens", "Brownstone Brooklyn", "Uptown Manhattan", "Downtown Manhattan"];
    bands.forEach((d, i) => {
      expect(d.className).not.toContain("twc-cband--frozen");
      expect(d.querySelector(".twc-cband__cue")).toBeTruthy();
      expect(d.querySelector("summary")!.getAttribute("aria-disabled")).toBeNull();
      expect(within(d).getByRole("link", { name: `Join ${names[i]}` }).getAttribute("href")).toBe(`/join?area=${areas[i]}`);
    });
  });

  it("each band's star chart names its neighborhoods, with the star key beside it", () => {
    const { container } = renderWithQueries(<Page />);
    const charts = [...container.querySelectorAll("svg.twc-starchart")];
    expect(charts.map((s) => s.getAttribute("aria-label"))).toEqual([
      "North Brooklyn constellation: Greenpoint, Williamsburg, Bushwick",
      "Western Queens constellation: Astoria, Long Island City, Hunters Point, Sunnyside, Woodside, Jackson Heights",
      "Brownstone Brooklyn constellation: DUMBO, Brooklyn Heights, Fort Greene, Clinton Hill, Cobble Hill, Boerum Hill, Prospect Heights, Carroll Gardens, Park Slope, Red Hook",
      "Uptown Manhattan constellation: Lincoln Square, Upper West Side, Central Park West / West 80s–90s, Carnegie Hill, Upper East Side",
      "Downtown Manhattan constellation: West Village, Greenwich Village, SoHo, Hudson Square, Tribeca",
    ]);
    expect([...container.querySelectorAll(".twc-cband__key")].map((k) => k.textContent)).toEqual(Array(5).fill("★ Neighborhood ✦ Member"));
  });

  it("seven experience tiles describe the ways to take part (not links), with five photos between them, the club's own captioned", () => {
    const { container } = renderWithQueries(<Page />);
    const grid = container.querySelector(".twc-grid6")!;
    const tiles = [...grid.querySelectorAll("article.twc-tile")];
    expect(tiles.map((a) => a.querySelector("h3")!.textContent)).toEqual(["Constellation Zooms", "Coffee Connections", "Constellation Meetups",
      "Expert Panels", "Hands-on Workshops", "Incubator Growth Sessions", "Happy Hours"]);
    expect(grid.querySelectorAll("a")).toHaveLength(0);
    expect(grid.querySelectorAll(".twc-tile--photo img")).toHaveLength(5);
    // The Zoom photo is stock, so it has no caption: the prototype's shows people's full names.
    expect([...grid.querySelectorAll("figure.twc-tile--photo")].map((f) => f.querySelector("figcaption")?.textContent ?? null)).toEqual(
      [null, "Coffee, Greenpoint", "Volleyball League", "Milk & Roses, Greenpoint", "Halloween, Williamsburg"]);
    for (const img of grid.querySelectorAll("img")) expect(img.alt).not.toBe("");
    expect(grid.children).toHaveLength(12);
  });

  it("after the program, the two event panels open the same pages as /events' do, without Bring a guest", () => {
    renderWithQueries(<Page />);
    const panels = screen.getByRole("region", { name: "Ideas and hosts" });
    expect(within(panels).getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Propose an event", "Host an event"]);
    expect(within(panels).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/events/propose", "/events/host"]);
    const letter = document.getElementById("letter")!;
    expect(panels.compareDocumentPosition(letter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("beside the letter, the partner card leads to the packages; no member quotes until there are real ones", () => {
    renderWithQueries(<Page />);
    const letter = document.getElementById("letter")!;
    expect(within(letter).getByRole("form", { name: "Newsletter sign-up" })).toBeTruthy();
    const card = within(letter).getByRole("complementary", { name: "Your brand here" });
    expect(within(card).getByRole("link", { name: "See packages" }).getAttribute("href")).toBe("/partnerships#packages");
    expect(document.body.textContent).not.toMatch(/Hear from members|Placeholder/);
  });

  it("closes on the pair of panels: one seat open in each Manhattan constellation, applied for through /contact, and the packages' prices", () => {
    renderWithQueries(<Page />);
    const duo = within(screen.getByRole("region", { name: "Lead or partner" }));
    expect(duo.getByRole("link", { name: "Apply to be an ambassador" }).getAttribute("href")).toBe("/contact?seat=Ambassador");
    expect(duo.getByRole("link", { name: "Ways to partner" }).getAttribute("href")).toBe("/partnerships");
    const text = screen.getByRole("region", { name: "Lead or partner" }).textContent;
    expect(text).toMatch(/Uptown and Downtown Manhattan have their ambassadors and are each looking for a programs lead\./);
    const facts = [...document.querySelectorAll(".twc-duo .twc-panel__info p")].map((p) => p.textContent);
    expect(facts).toEqual(["Uptown One seat open", "Downtown One seat open", "Term One year", "Event $500–1,500", "Letter From $150 an issue", "Founding From $7,500 a year"]);
  });

  it("the program shows up to eight upcoming public events as the canvas's cards, titled by the first one's month, each linking to its page", () => {
    const at = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const event = { uid: "u1", slug: "coffee", title: "Coffee morning", description: null, category: "Coffee", coverImageUrl: null, startTime: at, endTime: at,
      timeZone: "America/New_York", location: "Astoria", capacity: null, status: "SCHEDULED", host: { name: null, username: null }, goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [] };
    renderWithQueries(<Page />, [[["cal", "events", { tab: "upcoming", take: 8 }], { events: [event], total: 1, categories: [], host: null }]]);
    const month = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "America/New_York" }).format(new Date(at));
    const section = screen.getByRole("heading", { name: `Program, ${month}`, level: 2 }).closest("section")!;
    expect(within(section).getByRole("heading", { name: /^Coffee morning/, level: 3 })).toBeTruthy();
    const card = section.querySelector<HTMLElement>("ol.twc-evcards > li.twc-evc")!;
    // No cover: the photo slot is the constellation's colour, never a stand-in picture.
    expect(card.querySelector(".twc-evc__ph")!.className).toContain("twc-c-lilac");
    expect(card.querySelector("img")).toBeNull();
    expect(card.querySelector(".twc-evc__date abbr")!.textContent).toBe("WQ");
    expect(card.querySelector(".twc-evc__date abbr")!.getAttribute("title")).toBe("Western Queens");
    expect(card.querySelector(".twc-evc__meta")!.textContent).toMatch(/Astoria$/);
    // One link per card, its title (named with the foot's word); the foot and its ticket stub are decoration.
    expect(within(card).getAllByRole("link")).toHaveLength(1);
    expect(within(card).getByRole("link", { name: /^Coffee morning ?, RSVP$/ }).getAttribute("href")).toBe("/events/coffee");
    expect(card.querySelector(".twc-evc__foot")!.getAttribute("aria-hidden")).toBe("true");
    expect(card.querySelector(".twc-evc__tix")!.textContent).toMatch(/Lucky\s*you/i);
    expect(within(section).getByRole("link", { name: "See the calendar" }).getAttribute("href")).toBe("/events");
  });

  it("a program card shows the event's own cover, from our own origin, filling the card's photo slot", () => {
    const at = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const event = { uid: "u1", slug: "coffee", title: "Coffee morning", description: null, category: null, coverImageUrl: "https://images.example/p.jpg", coverSrc: "/media/covers/u1?v=abc123def456", startTime: at, endTime: at,
      timeZone: "America/New_York", location: null, capacity: null, status: "SCHEDULED", host: { name: null, username: null }, goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [] };
    const bare = { ...event, uid: "u2", slug: "walk", title: "Walk", coverImageUrl: null, coverSrc: null };
    const { container } = renderWithQueries(<Page />, [[["cal", "events", { tab: "upcoming", take: 8 }], { events: [event, bare], total: 2, categories: [], host: null }]]);
    const [first, second] = container.querySelectorAll(".twc-evc");
    const img = first.querySelector<HTMLImageElement>(".twc-evc__ph img")!;
    expect([img.getAttribute("src"), img.alt]).toEqual([event.coverSrc, ""]);
    expect(img.className).toContain("object-cover");
    expect(second.querySelector("img")).toBeNull();
  });

  it("a program card stacks its date, gives its hours, its constellation's short name and one word for the foot", () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T12:00:00.000Z"), toFake: ["Date"] });
    onTestFinished(() => void vi.useRealTimers());
    const base = { uid: "u", slug: "s", description: null, category: null, coverImageUrl: null, startTime: "2026-12-14T17:00:00.000Z", endTime: "2026-12-14T18:30:00.000Z",
      timeZone: "America/New_York", location: "West Street Coffee, 67 West St, Greenpoint", capacity: null, status: "SCHEDULED" as const, host: { name: null, username: null }, goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [] };
    const card = (o: Partial<CalEvent> & { title: string }) => programCard({ ...base, ...o });
    expect(card({ title: "Book swap" })).toMatchObject({ day: "14 Dec", weekday: "Mon", hours: "12:00–1:30 pm", short: "NB", where: "West Street Coffee", go: "RSVP" });
    expect(card({ title: "All-Constellation Zoom", location: "Zoom" }).short).toBe("All");
    expect(card({ title: "Supper club", location: "12 Main St" }).short).toBeUndefined();
    expect(card({ title: "Coffee", capacity: 4, spotsLeft: 0 })).toMatchObject({ go: "Waitlist", note: "Full: see the waitlist" });
    expect(card({ title: "Coffee", status: "CANCELLED" })).toMatchObject({ go: "Details", note: "Cancelled" });
    expect(hoursOf({ ...base, startTime: "2026-12-14T15:00:00.000Z", endTime: "2026-12-14T18:00:00.000Z" })).toBe("10:00 am–1:00 pm");
    expect(hoursOf({ ...base, endTime: base.startTime })).toBe("12:00 pm");
    // Runs past midnight in its own zone: the end's day too (Sat 9 am to Sun 5 pm in New York).
    expect(hoursOf({ ...base, startTime: "2026-12-19T14:00:00.000Z", endTime: "2026-12-20T22:00:00.000Z" })).toBe("9:00 am–Sun 20 Dec, 5:00 pm");
    // As the event page's RSVP panel answers: tickets on sale are bought, not yet on sale is no RSVP and no waitlist.
    const ticketed = (more: object) => ({ kind: "ticketed" as const, memberPrice: "$20", guestPrice: "$30", ...more });
    expect(card({ title: "Supper", access: ticketed({ online: true }) }).go).toBe("Tickets");
    expect(card({ title: "Supper", access: ticketed({ online: true }), capacity: 20, spotsLeft: 0 })).toMatchObject({ go: "Details", note: "Sold out" });
    expect(card({ title: "Supper", access: ticketed({}), capacity: 4, spotsLeft: 0 })).toMatchObject({ go: "Details", note: "Sold out" });
    expect(card({ title: "Supper", access: ticketed({ atDoor: true }), capacity: 4, spotsLeft: 0 })).toMatchObject({ go: "Waitlist", note: "Full: see the waitlist" });
    expect(card({ title: "Supper", access: ticketed({ online: true }), status: "CANCELLED" })).toMatchObject({ go: "Details", note: "Cancelled" });
    // Over: nothing to answer, whatever it was (a calendar month's earlier events).
    vi.setSystemTime(new Date("2026-12-15T12:00:00.000Z"));
    expect(card({ title: "Coffee", capacity: 4, spotsLeft: 0 })).toMatchObject({ go: "Details", note: "Ended" });
    expect(card({ title: "Coffee", status: "CANCELLED" })).toMatchObject({ go: "Details", note: "Cancelled" });
  });

  it("a program row says only what the event says: its constellation and place, never a call's link", () => {
    const base = { uid: "u", slug: "s", description: null, category: null, coverImageUrl: null, startTime: "2026-12-03T00:00:00.000Z", endTime: "2026-12-03T01:00:00.000Z",
      timeZone: "America/New_York", location: null, capacity: null, status: "SCHEDULED" as const, host: { name: null, username: null }, goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [] };
    const row = (o: Partial<CalEvent> & { title: string }) => programRow({ ...base, ...o });
    expect(row({ title: "Constellation Zoom: North Brooklyn", location: "https://us02web.zoom.us/j/123?pwd=x" })).toEqual({
      field: "twc-c-ev-mint", tag: "North Brooklyn", weekday: "Wed", date: "2", month: "December", time: "7:00 pm", where: "Online", note: null });
    expect(row({ title: "Incubator Growth Session", location: "Online · small group" })).toMatchObject({ field: "twc-c-ev-peri", tag: "All constellations", where: "Online · small group" });
    // The club's own short name for its North Brooklyn constellation, over an online place's "all".
    expect(row({ title: "NBWC: December Zoom", location: "Online · Zoom" })).toMatchObject({ tag: "North Brooklyn", where: "Online · Zoom" });
    expect(row({ title: "All-Constellation Zoom", location: "Zoom" }).tag).toBe("All constellations");
    expect(row({ title: "Expert Panel", location: "Greenpoint Library" }).tag).toBe("North Brooklyn");
    expect(row({ title: "Party", location: "Flower Cat, 162 Noble St, Greenpoint" })).toMatchObject({ where: "Flower Cat", tag: "North Brooklyn" });
    expect(row({ title: "Coffee", location: "Online: us02web.zoom.us/j/99" }).where).toBe("Online");
    expect(row({ title: "Coffee", location: "Online, meeting 812 3456 7890" }).where).toBe("Online");
    // Brownstone Brooklyn's ten neighborhoods (owner, 2026-12-16), each by its own name only.
    for (const hood of ["DUMBO", "Brooklyn Heights", "Fort Greene", "Clinton Hill", "Prospect Heights", "Park Slope"])
      expect(row({ title: "Coffee", location: `Some Café, 1 Main St, ${hood}` }), hood).toMatchObject({ field: "twc-c-ev-sky", tag: "Brownstone Brooklyn" });
    expect(row({ title: "NBWC Walk", location: "Brooklyn Heights Promenade" }).tag).toBe("North Brooklyn"); // the title says whose it is
    for (const location of ["1 Park Ave", "Brooklyn", "Heights Books, 5 Hill St", "12 Greene Ave, Brooklyn", "Prospect Park"])
      expect(row({ title: "Coffee", location }).tag, location).toBeUndefined();
    expect(row({ title: "Supper club", location: "12 Main St" })).toMatchObject({ field: "twc-c-ev-peri", tag: undefined, where: "12 Main St" });
    expect(row({ title: "North Brooklyn meets Western Queens" }).tag).toBeUndefined();
    expect(row({ title: "Coffee", location: "https://maps.google.com/x" }).where).toBeNull();
    expect(row({ title: "Coffee", status: "CANCELLED" }).note).toBe("Cancelled");
    expect(row({ title: "Coffee", capacity: 4, spotsLeft: 0 }).note).toBe("Full: see the waitlist");
  });

  it("the program with no events (or Cal down) is one line under the tiles linking the calendar, not an empty section", () => {
    const { container } = renderWithQueries(<Page />, [[["cal", "events", { tab: "upcoming", take: 8 }], { events: [], total: 0, categories: [], host: null }]]);
    expect(screen.queryByRole("heading", { name: /^Program/ })).toBeNull();
    expect(container.querySelector(".twc-evcards")).toBeNull();
    expect(screen.getByText(/New dates are posted as they’re announced/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "See the calendar" }).getAttribute("href")).toBe("/events");
  });

  it("past events: at most six flyer cards, newest first, with a link to every past event on /events", () => {
    const { container } = renderWithQueries(<Page />, [[["cal", "events", { tab: "past", take: 6 }], { events: [], total: 0, categories: [], host: null }]]);
    const section = screen.getByRole("heading", { name: "Past events", level: 2 }).closest("section")!;
    const cards = section.querySelectorAll(".twc-past__card");
    expect(cards.length).toBe(6);
    const times = [...section.querySelectorAll("time")].map((t) => Date.parse(t.getAttribute("datetime")!));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(container.querySelectorAll(".twc-past__card").length).toBe(6);
    expect(within(section).getByRole("link", { name: "See all past events" }).getAttribute("href")).toBe("/events");
  });

  it("while the calendar loads the program shows nothing, so no empty state flashes first", () => {
    renderWithQueries(<Page />);
    expect(screen.queryByRole("heading", { name: /^Program/ })).toBeNull();
    expect(screen.queryByText(/New dates are posted/)).toBeNull();
  });

  it("opens with the page's own h1 and one plain line saying what the Collective is", () => {
    renderWithQueries(<Page />);
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Find your people. Build what comes next.");
    expect(h1.className).not.toMatch(/sr-only/);
    expect(h1.parentElement!.textContent).toMatch(/A local-first network of women in business, one neighborhood at a time/);
  });

  it("the letter has its own email signup at #letter", () => {
    const { container } = renderWithQueries(<Page />);
    const letter = container.querySelector("section#letter")!;
    expect(within(letter as HTMLElement).getByRole("heading", { name: "The Collective letter", level: 2 })).toBeTruthy();
    expect(within(letter as HTMLElement).getByRole("textbox", { name: /email/i })).toBeTruthy();
    // The Guest arch's "Start free" (Tiers spec §6) stays on this page, at this letter.
    expect(screen.getByRole("link", { name: "Start free" }).getAttribute("href")).toBe("#letter");
    expect(container.querySelectorAll("#letter")).toHaveLength(1);
  });

  // The site says events; the only gatherings are the owner's own sentences on two tiles and the partner card (2026-12-16).
  it("says gathering only where the owner's prototype does and, without a roster, names no member beyond the founder", () => {
    const { container } = renderWithQueries(<Page />);
    expect(container.textContent.match(/[\w-]+ gathering\b/gi)).toEqual(["coffee gathering", "in-person gathering", "every gathering"]);
    expect(container.textContent).not.toMatch(/Shauna/);
  });

  it("drops the old decorations: no scallop, ribbon, polaroid, stamp, ticket or retired script face, and nothing loops", () => {
    const { container } = renderWithQueries(<Page />);
    expect(container.querySelector(".twc-scallop, .sb-ribbon, .twc-ribbon, .twc-polaroid, .sb-stamp, .twc-stamp, .twc-ticket, .font-script, .font-fragment, .sb-write, .animate-marquee")).toBeNull();
    expect(screen.queryByRole("button", { name: /Pause/ })).toBeNull();
  });

  it("the only prices outside the membership section are the partner ranges", () => {
    const { container } = renderWithQueries(<Page />);
    const outside = [...container.querySelectorAll("main > *")].filter((el) => !el.closest(".twc-duo, .twc-arches"));
    for (const el of outside) expect(el.textContent).not.toMatch(/\$\d/);
  });
});
