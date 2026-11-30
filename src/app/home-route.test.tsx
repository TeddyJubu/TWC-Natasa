// @vitest-environment jsdom
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { programRow } from "@/app/canvas/program";
import type { CalEvent } from "@/features/cal/types";
import type { RosterMember } from "@/features/roster/queries";
import { renderWithQueries } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";
import { fake } from "@/test/fake-fns";

vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/roster/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route } from "@/routes/index";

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

  it("an empty roster: no member strip; open seats only where a constellation isn't live, and no card row or placeholder lead on a live one", () => {
    const { container } = renderWithQueries(<Page />, withRoster({ members: [], leads: {} }));
    expect(container.querySelector(".twc-members")).toBeNull();
    expect(container.querySelectorAll(".sc-pick")).toHaveLength(0);
    const bands = bandsOf(container);
    for (const d of bands.slice(0, 2)) { // North Brooklyn and Western Queens are live
      const svg = d.querySelector("svg.twc-starchart")!;
      expect(subLabels(svg)).toEqual(["★ neighborhood · ✦ member"]);
      expect(svg.querySelector("path.sc-open")!.getAttribute("d")).toBe("");
      expect(d.querySelector(".twc-pf")).toBeNull();
    }
    for (const d of bands.slice(2)) {
      const svg = d.querySelector("svg.twc-starchart")!;
      expect(subLabels(svg).slice(0, -1).every((t) => t === "Your star here")).toBe(true);
      expect([...d.querySelectorAll(".twc-pf-card")].map((c) => c.classList.contains("is-open"))).toEqual([true, true]);
    }
    // No lead named for Western Queens: no "Led by" placeholder; North Brooklyn keeps its founder.
    expect(bands[1].querySelector(".twc-cband__facts")).toBeNull();
    expect(bands[0].querySelector(".twc-cband__facts")!.textContent).toBe("Led byNataša Tuohy");
  });

  it("while the roster loads: no open-seat cards on a live band and no placeholder lead", () => {
    const { container } = renderWithQueries(<Page />);
    const [nb, wq] = bandsOf(container);
    expect(nb.querySelector(".twc-pf")).toBeNull();
    expect(wq.querySelector(".twc-pf")).toBeNull();
    expect(wq.querySelector(".twc-cband__facts")).toBeNull();
  });

  it("a roster: one star per member in her neighborhood and nothing invented (no counts), her card has her photo and name", () => {
    const { container } = renderWithQueries(<Page />, withRoster(ROSTER));
    const [nb, wq, sb] = bandsOf(container);
    const nbChart = nb.querySelector("svg.twc-starchart")!;
    expect([...nbChart.querySelectorAll("g.sc-pick")].map((p) => p.querySelector("title")!.textContent)).toEqual(
      ["Ada Example · Potter · Clay Co, Greenpoint", "Bea Sample, Greenpoint", "Cy Placeholder · Florist, Williamsburg"]);
    expect(nbChart.querySelectorAll("path.sc-mem")).toHaveLength(3);
    expect(subLabels(nbChart)).toEqual(["★ neighborhood · ✦ member"]);
    expect(nbChart.getAttribute("aria-label")).toBe("North Brooklyn constellation: Greenpoint, Williamsburg, Bushwick");
    expect(nbChart.textContent).not.toMatch(/\d+ members?/);
    expect(wq.querySelectorAll("path.sc-mem")).toHaveLength(1);
    expect(sb.querySelectorAll("path.sc-mem")).toHaveLength(0);
    expect(sb.querySelectorAll(".twc-pf-card.is-open")).toHaveLength(2);

    const cards = [...nb.querySelectorAll(".twc-pf-card")];
    expect(cards.map((c) => c.querySelector("img")!.getAttribute("alt"))).toEqual(["Ada Example", "Bea Sample", "Cy Placeholder"]);
    expect(cards[0].querySelector("img")!.getAttribute("src")).toBe("/media/roster/ada-example.webp");
    expect(cards[0].textContent).toBe("AdaExample01Potter" + "Clay Co" + "Greenpoint");
    expect(wq.querySelector(".twc-cband__facts")!.textContent).toBe("Led byEve Testcase");
  });

  it("hovering a member's star lights her card, and her card lights her star", () => {
    const { container } = renderWithQueries(<Page />, withRoster(ROSTER));
    const nb = bandsOf(container)[0];
    const star = nb.querySelector<SVGGElement>("g.sc-pick")!, id = star.dataset.m!;
    fireEvent.mouseOver(star.querySelector("circle")!);
    expect(nb.querySelector(`.twc-pf-card[data-m="${id}"]`)!.classList.contains("is-hl")).toBe(true);
    fireEvent.mouseOver(nb.querySelectorAll(".twc-pf-card")[2]);
    expect(star.querySelector("path")!.classList.contains("is-hl")).toBe(false);
    expect(nb.querySelectorAll("g.sc-pick path")[2].classList.contains("is-hl")).toBe(true);
  });

  it("each star is a keyboard button: Enter shows her card", () => {
    renderWithQueries(<Page />, withRoster(ROSTER));
    const star = screen.getByRole("button", { name: "Cy Placeholder · Florist, Williamsburg: show her card" });
    expect(star.getAttribute("tabindex")).toBe("0");
    fireEvent.keyDown(star, { key: "Enter" });
    const card = screen.getByRole("region", { name: "North Brooklyn member profiles" }).querySelector(`[data-m="${star.dataset.m}"]`)!;
    expect(card.classList.contains("is-hl")).toBe(true);
  });

  it("Brownstone Brooklyn promises no date and offers launch news from the letter; North Brooklyn has its own words", () => {
    const { container } = renderWithQueries(<Page />, withRoster(ROSTER));
    const [nb, , sb] = bandsOf(container);
    expect(sb.textContent).not.toMatch(/December|calendar/);
    expect(within(sb).getByRole("link", { name: "Get launch news" }).getAttribute("href")).toBe("/#letter");
    expect(nb.textContent).not.toMatch(/Meet the women shaping our community|The women behind the Collective/i);
    for (const d of bandsOf(container)) expect(d.querySelector("summary .twc-cband__cue[aria-hidden]")).toBeTruthy();
  });

  it("the profile slider is keyboard reachable, with labelled previous and next buttons", () => {
    renderWithQueries(<Page />, withRoster(ROSTER));
    const region = screen.getByRole("region", { name: "North Brooklyn member profiles" });
    expect(region.tabIndex).toBe(0);
    expect(screen.getAllByRole("button", { name: "Next profiles" })).toHaveLength(5);
    expect(screen.getAllByRole("button", { name: "Previous profiles" })).toHaveLength(5);
  });

  it("the member strip shows roster portraits with name and role · neighborhood, both areas in turn, and opens the directory once", () => {
    const { container } = renderWithQueries(<Page />, withRoster(ROSTER));
    const strip = screen.getByRole("heading", { name: "The women behind the collective", level: 2 }).closest("section")!;
    const items = [...strip.querySelectorAll<HTMLLIElement>("li.twc-strip__item")];
    expect(items.map((a) => a.textContent)).toEqual(["Ada ExamplePotter · Greenpoint", "Dee FixtureBaker · Astoria", "Bea SampleGreenpoint", "Cy PlaceholderFlorist · Williamsburg"]);
    expect(within(strip).getAllByRole("link")).toHaveLength(1);
    expect(within(strip).getByRole("link", { name: /Open the directory/ }).getAttribute("href")).toBe("/directory");
    expect(container.textContent).not.toMatch(/demo/i);
  });

  it("the strip leaves out the founder, who is named as North Brooklyn's lead", () => {
    renderWithQueries(<Page />, withRoster({ ...ROSTER, members: [person("Fay Founder", "Greenpoint", "NB", { founder: true }), ...ROSTER.members] }));
    const strip = screen.getByRole("heading", { name: "The women behind the collective", level: 2 }).closest("section")!;
    expect(strip.textContent).not.toMatch(/Fay Founder/);
  });

  it("while the roster loads the strip keeps its space; with an empty roster there is no strip", () => {
    const pending = renderWithQueries(<Page />);
    expect(pending.container.querySelector(".twc-members--pending")).toBeTruthy();
    pending.unmount();
    const empty = renderWithQueries(<Page />, withRoster({ members: [], leads: {} }));
    expect(empty.container.querySelector(".twc-members")).toBeNull();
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

  it("describes the collective as an Organization and WebSite, with absolute URLs and no guessed sameAs", () => {
    vi.stubEnv("VITE_SITE_URL", "https://example.com/");
    try {
      const { scripts } = (Route.options.head as () => { scripts: { type: string; children: string }[] })();
      expect(scripts).toHaveLength(1);
      expect(scripts[0].type).toBe("application/ld+json");
      const graph = JSON.parse(scripts[0].children)["@graph"];
      expect(graph.map((n: { "@type": string }) => n["@type"])).toEqual(["Organization", "WebSite"]);
      expect(graph[0]).toMatchObject({ name: "The Women’s Collective", url: "https://example.com/", logo: "https://example.com/apple-touch-icon.png" });
      expect(graph[0].sameAs).toBeUndefined();
      expect(graph[1].url).toBe("https://example.com/");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("has no structured data without a site URL", () => {
    vi.stubEnv("VITE_SITE_URL", "");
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

  it("five constellation bands, as closed native details: the two live ones join, the others look for leads", () => {
    renderWithQueries(<Page />);
    const section = screen.getByRole("heading", { name: "Five constellations", level: 2 }).closest("section")!;
    const bands = [...section.querySelectorAll("details.twc-cband")] as HTMLDetailsElement[];
    expect(bands.map((d) => d.querySelector(".twc-cband__name")!.textContent)).toEqual(
      ["North Brooklyn", "Western Queens", "Brownstone Brooklyn", "Uptown Manhattan", "Downtown Manhattan"]);
    expect(bands.map((d) => d.querySelector(".twc-cband__st")!.textContent)).toEqual(
      ["Live · Founding 50", "Live", "Launching", "Ambassador wanted", "Ambassador wanted"]);
    expect(bands.every((d) => !d.open)).toBe(true);
    expect(within(bands[0]).getByRole("link", { name: "Join North Brooklyn" }).getAttribute("href")).toBe("/join");
    expect(within(bands[1]).getByRole("link", { name: "Join Western Queens" }).getAttribute("href")).toBe("/join");
    for (const d of bands.slice(2)) expect(within(d).getByRole("link", { name: "Apply to lead it" }).getAttribute("href")).toBe("/contact");
  });

  it("each band's star chart names its neighborhoods, with a legend; open seats only where no member lives", () => {
    const { container } = renderWithQueries(<Page />);
    const charts = [...container.querySelectorAll("svg.twc-starchart")];
    expect(charts.map((s) => s.getAttribute("aria-label"))[0]).toBe("North Brooklyn constellation: Greenpoint, Williamsburg, Bushwick");
    expect(charts).toHaveLength(5);
    expect(subLabels(charts[0]).at(-1)).toBe("★ neighborhood · ✦ member");
    expect(subLabels(charts[4]).at(-1)).toBe("★ neighborhood · ✦ member · ☆ open seat");
    expect(charts[4].textContent).toMatch(/Your star here/);
  });

  it("seven experience tiles describe the ways to take part (not links), with five uncaptioned photos between them", () => {
    const { container } = renderWithQueries(<Page />);
    const grid = container.querySelector(".twc-grid6")!;
    const tiles = [...grid.querySelectorAll("article.twc-tile")];
    expect(tiles.map((a) => a.querySelector("h3")!.textContent)).toEqual(["Constellation Zooms", "Coffee Connections", "Constellation Meetups",
      "Expert Panels", "Hands-on Workshops", "Incubator Growth Sessions", "Happy Hours"]);
    expect(grid.querySelectorAll("a")).toHaveLength(0);
    expect(grid.querySelectorAll(".twc-tile--photo img")).toHaveLength(5);
    expect(grid.querySelectorAll(".twc-tile--photo span, figcaption")).toHaveLength(0);
    expect(grid.children).toHaveLength(12);
  });

  it("the program shows up to five upcoming public events, titled by the first one's month, each linking to its page", () => {
    const at = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const event = { uid: "u1", slug: "coffee", title: "Coffee morning", description: null, category: "Coffee", coverImageUrl: null, startTime: at, endTime: at,
      timeZone: "America/New_York", location: "Astoria", capacity: null, status: "SCHEDULED", host: { name: null, username: null }, goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [] };
    renderWithQueries(<Page />, [[["cal", "events", { tab: "upcoming", take: 5 }], { events: [event], total: 1, categories: [], host: null }]]);
    const month = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "America/New_York" }).format(new Date(at));
    const section = screen.getByRole("heading", { name: `Program, ${month}`, level: 2 }).closest("section")!;
    expect(within(section).getByRole("heading", { name: /^Coffee morning/, level: 3 })).toBeTruthy();
    const strip = section.querySelector(".twc-ev")!;
    expect(strip.className).toContain("twc-c-lilac");
    expect(strip.querySelector(".twc-prog__facts li")!.textContent).toBe("Western Queens");
    expect(strip.textContent).toMatch(/Astoria.*Included in membership.*First visit free for invited guests/);
    expect(within(section).getByRole("link", { name: "Coffee morning" }).getAttribute("href")).toBe("/events/coffee");
    expect(within(section).getByRole("link", { name: /^Come as a guest/ }).getAttribute("href")).toBe("/events/coffee");
  });

  it("a program strip opens with the event's poster, whole and from our own origin; with no posters there is no column", () => {
    const at = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const event = { uid: "u1", slug: "coffee", title: "Coffee morning", description: null, category: null, coverImageUrl: "https://images.example/p.jpg", coverSrc: "/media/covers/u1?v=abc123def456", startTime: at, endTime: at,
      timeZone: "America/New_York", location: null, capacity: null, status: "SCHEDULED", host: { name: null, username: null }, goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [] };
    const bare = { ...event, uid: "u2", slug: "walk", title: "Walk", coverImageUrl: null, coverSrc: null };
    const show = (events: unknown[]) => renderWithQueries(<Page />, [[["cal", "events", { tab: "upcoming", take: 5 }], { events, total: events.length, categories: [], host: null }]]).container;
    const strips = [...show([event, bare]).querySelectorAll(".twc-prog--posters .twc-ev")];
    expect(strips.map((s) => s.firstElementChild!.className)).toEqual(["twc-prog__poster", "twc-prog__poster"]);
    const img = strips[0].querySelector("img")!;
    expect([img.getAttribute("src"), img.alt, img.className]).toEqual([event.coverSrc, "", "object-contain"]);
    expect(strips[1].firstElementChild!.childNodes).toHaveLength(0);
    cleanup();
    const none = show([bare]);
    expect(none.querySelector(".twc-ev")).toBeTruthy();
    expect(none.querySelector(".twc-prog--posters, .twc-prog__poster")).toBeNull();
  });

  it("a program row says only what the event says: its constellation, its kind, and never a call's link or a headshot's cost", () => {
    const base = { uid: "u", slug: "s", description: null, category: null, coverImageUrl: null, startTime: "2026-12-03T00:00:00.000Z", endTime: "2026-12-03T01:00:00.000Z",
      timeZone: "America/New_York", location: null, capacity: null, status: "SCHEDULED" as const, host: { name: null, username: null }, goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [] };
    const row = (o: Partial<CalEvent> & { title: string }, member = false) => programRow({ ...base, ...o }, member);
    expect(row({ title: "Constellation Zoom: North Brooklyn", location: "https://us02web.zoom.us/j/123?pwd=x" })).toEqual({
      field: "twc-c-ev-mint", tag: { short: "NB", name: "North Brooklyn" }, weekday: "Wed", date: "2", month: "December", time: "7:00 pm",
      access: ["Included in membership", "North Brooklyn members"], where: "Online", cta: "Join to attend", to: "membership" });
    expect(row({ title: "Incubator Growth Session", location: "Online · small group" })).toMatchObject({ field: "twc-c-ev-peri", tag: { short: "All" }, where: "Online · small group", access: ["Members only", "Separate paid program"] });
    // The club's own short name for its North Brooklyn constellation, over an online place's "all".
    expect(row({ title: "NBWC: December Zoom", location: "Online · Zoom" })).toMatchObject({ tag: { short: "NB" }, where: "Online · Zoom" });
    expect(row({ title: "All-Constellation Zoom", location: "Zoom" }).access).toEqual(["Business members", "All-Constellation Access"]);
    expect(row({ title: "Expert Panel: Pricing your services", location: "Greenpoint Library" })).toMatchObject({ tag: { short: "NB" }, cta: "Get tickets", to: "event" });
    expect(row({ title: "Expert Panel", location: "Greenpoint" }, true)).toMatchObject({ cta: "Save a seat", to: "event" });
    expect(row({ title: "Coffee", location: "Online: us02web.zoom.us/j/99" }).where).toBe("Online");
    expect(row({ title: "Coffee", location: "Online, meeting 812 3456 7890" }).where).toBe("Online");
    // Nothing known: no tag, no access lines, the plain link.
    expect(row({ title: "Supper club", location: "12 Main St" })).toMatchObject({ field: "twc-c-ev-peri", tag: undefined, access: [], where: "12 Main St", cta: "Details and RSVP", to: "event" });
    expect(row({ title: "Constellation Meetup", location: "12 Main St" }).access).toEqual([]);
    expect(row({ title: "North Brooklyn meets Western Queens" }).tag).toBeUndefined();
    expect(row({ title: "Headshots and coffee", category: "Coffee" })).toMatchObject({ access: [], cta: "Details and RSVP" });
    expect(row({ title: "Coffee", location: "https://maps.google.com/x" }).where).toBeNull();
    expect(row({ title: "Coffee", status: "CANCELLED" })).toMatchObject({ where: "Cancelled", access: [], cta: "Details" });
    expect(row({ title: "Coffee", capacity: 4, spotsLeft: 0 }).cta).toBe("Full: see the waitlist");
  });

  it("the program with no events (or Cal down) is one line under the tiles linking the calendar, not an empty section", () => {
    const { container } = renderWithQueries(<Page />, [[["cal", "events", { tab: "upcoming", take: 5 }], { events: [], total: 0, categories: [], host: null }]]);
    expect(screen.queryByRole("heading", { name: /^Program/ })).toBeNull();
    expect(container.querySelector(".twc-ev")).toBeNull();
    expect(screen.getByText(/New dates are posted as they’re announced/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "See the calendar" }).getAttribute("href")).toBe("/events");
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

  it("the letter has its own email signup at #letter, and no placeholder partner card", () => {
    const { container } = renderWithQueries(<Page />);
    const letter = container.querySelector("section#letter")!;
    expect(within(letter as HTMLElement).getByRole("heading", { name: "The Collective letter", level: 2 })).toBeTruthy();
    expect(within(letter as HTMLElement).getByRole("textbox", { name: /email/i })).toBeTruthy();
    expect(container.textContent).not.toMatch(/Your brand here/i);
    expect(screen.queryByRole("link", { name: /See packages/ })).toBeNull();
    // The Guest arch's "Get the newsletter" stays on this page, at this letter.
    expect(screen.getByRole("link", { name: "Get the newsletter" }).getAttribute("href")).toBe("#letter");
    expect(container.querySelectorAll("#letter")).toHaveLength(1);
  });

  it("lead or partner: ambassadors write through /contact, partners see /partnerships and the canvas's price ranges", () => {
    const { container } = renderWithQueries(<Page />);
    const partner = screen.getByRole("heading", { name: "Partner with us" }).closest(".twc-panel")!;
    expect([...partner.querySelectorAll(".twc-panel__info p")].map((p) => p.textContent)).toEqual(
      ["Event$500–1,500", "Letter$150–500 an issue", "Founding$7,500–10,000 a year"]);
    expect(container.textContent).toMatch(/Uptown.?Two seats open/);
    expect(screen.getByRole("link", { name: "Apply to be an ambassador" }).getAttribute("href")).toBe("/contact");
    expect(screen.getByRole("link", { name: /Ways to partner/ }).getAttribute("href")).toBe("/partnerships");
  });

  it("never says gathering (the word is events) and, without a roster, names no member beyond the founder", () => {
    const { container } = renderWithQueries(<Page />);
    expect(container.textContent).not.toMatch(/gathering/i);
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
