// @vitest-environment jsdom
// The design canvas's own pages (owner decision, 2026-11-26: no deliberate differences from the canvas; use real data):
// /constellations, /membership and /leadership, and the shared Arches and Bands. Members and leaders come only from the
// roster (rosterQuery); this public repo names no member.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";
import { INDEXED } from "@/app/seo";
import { FOUNDING } from "@/features/membership/tiers-spec";
import { Refusal } from "@/app/refusal";
import { rosterQuery } from "@/features/roster/queries";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route as Constellations } from "@/routes/constellations";
import { Route as Membership } from "@/routes/membership";
import { Route as Leadership } from "@/routes/leadership";

afterEach(cleanup);
type AnyRoute = { options: { component?: unknown } };
const viewer: [unknown[], unknown] = [["viewer"], { signedIn: false, member: false, admin: false }];
const EMPTY = { members: [], leads: {} };
const ROSTER = {
  leads: { WQ: "Wren Example" },
  members: [
    { name: "Ann Example", hood: "Greenpoint", constellation: "NB", photo: "/media/roster/ann.webp", role: "Florist", business: "Stems", founder: true },
    { name: "Cleo Sample", hood: "Williamsburg", constellation: "NB", photo: "/media/roster/cleo.webp", role: "Potter", business: "Kiln" },
    { name: "Bea Sample", hood: "Astoria", constellation: "WQ", photo: "/media/roster/bea.webp" },
  ],
};
const show = (route: AnyRoute, roster: unknown = EMPTY) => {
  const Page = route.options.component as React.ComponentType;
  return renderWithQueries(<Page />, [viewer, [["roster"], roster], [["member-count"], null]]);
};
const main = () => screen.getByRole("main");

describe.each([["/constellations", Constellations], ["/membership", Membership], ["/leadership", Leadership]] as const)("%s", (path, route) => {
  it("is indexed, with one main, one h1 and no skipped headings", () => {
    expect(INDEXED.has(path)).toBe(true);
    show(route);
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expectNoSkippedHeadings();
  });
});

describe("/constellations", () => {
  it("draws the five live bands; each opens and joins, and its cards are its roster members (the founder leads North Brooklyn, as on the canvas, with no card)", () => {
    show(Constellations, ROSTER);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Five Constellations");
    const bands = [...main().querySelectorAll("details.twc-cband")];
    expect(bands.map((b) => b.querySelector(".twc-cband__name")!.textContent)).toEqual(
      ["North Brooklyn Women Collective", "Western Queens Women’s Collective", "Brownstone Brooklyn Women’s Collective", "Uptown Manhattan Women’s Collective", "Downtown Manhattan Women’s Collective"]);
    // Each band's index carries its star name, as the Claude export draws it (owner's request, 2026-12-19); drawn, never
    // read out before the band's name (PUB-14).
    expect(bands.map((b) => b.querySelector(".twc-cband__no")!.textContent)).toEqual(["Nº1Pleiades", "Nº2Lyra", "Nº3Cassiopeia", "Nº4Andromeda", "Nº5Vega"]);
    for (const b of bands) expect(b.querySelector(".twc-cband__no")!.getAttribute("aria-hidden")).toBe("true");
    const nb = within(bands[0] as HTMLElement);
    expect(nb.getByAltText("Cleo Sample").getAttribute("src")).toBe("/media/roster/cleo.webp");
    expect(nb.getByText("Kiln")).toBeTruthy();
    expect(nb.queryByAltText("Ann Example")).toBeNull();
    expect(nb.getByRole("link", { name: /^Join North Brooklyn/ }).getAttribute("href")).toBe("/join?area=north-brooklyn");
    const areas = ["north-brooklyn", "queens", "brownstone-brooklyn", "uptown-manhattan", "downtown-manhattan"];
    bands.forEach((b, i) => {
      expect(b.className).not.toContain("twc-cband--frozen");
      expect(b.querySelector(".twc-cband__st")!.textContent).toBe(i === 0 ? "Live · Founding 50" : "Live");
      expect(b.querySelector("a")!.getAttribute("href")).toBe(`/join?area=${areas[i]}`);
      expect(b.querySelector("svg.twc-starchart")).toBeTruthy();
    });
    // Western Queens' band shows its roster member's card.
    expect(within(bands[1] as HTMLElement).getByAltText("Bea Sample").getAttribute("src")).toBe("/media/roster/bea.webp");
    // The chart: one spark per roster member with a card (not the founder), counted in her neighborhood.
    const chart = bands[0].querySelector("svg.twc-starchart")!;
    expect(chart.querySelectorAll("path.sc-mem")).toHaveLength(1);
    expect(chart.querySelector("g.sc-pick title")!.textContent).toBe("Cleo Sample · Potter · Kiln, Williamsburg");
    expect(chart.textContent).toContain("1 member");
    expect(chart.querySelectorAll(".sc-open")).toHaveLength(0);
  });

  // The Claude export's order (owner's request, 2026-12-19): the bands straight after the head, the site's own zip search
  // after them, the Star dictionary last. The invite to be listed is the Directory's (visitor-directory.test.tsx).
  it("puts the bands right under the page head, then the zip search and the Star dictionary", () => {
    show(Constellations);
    expect([...main().children].map((el) => el.className)).toEqual(["twc-phd", "twc-cbands", "twc-find", "twc-dict"]);
    expect([...main().querySelectorAll("section h2")].map((h) => h.textContent)).toEqual(
      ["Find your constellation", "Our star dictionary"]);
    const sky = [...main().querySelectorAll(".twc-dict__star")].map((n) => n.textContent);
    expect(sky).toEqual([...main().querySelectorAll(".twc-cband__no b")].map((b) => b.textContent));
  });

  it("with no roster draws no open seats and names nobody; all five live bands have a chart", () => {
    show(Constellations);
    expect(main().querySelectorAll(".twc-pf-card.is-open")).toHaveLength(0);
    expect(main().querySelector(".twc-pf-card:not(.is-open)")).toBeNull();
    expect(main().querySelector("img[src^='/media/roster/']")).toBeNull();
    const charts = [...main().querySelectorAll("svg.twc-starchart")];
    expect(charts).toHaveLength(5);
    for (const chart of charts) {
      expect(chart.querySelectorAll(".sc-mem, .sc-open")).toHaveLength(0);
      expect(/\d+ members?/.test(chart.textContent ?? "")).toBe(false);
    }
  });

  it("all five bands are live: each has its body, join link and no open seats", () => {
    show(Constellations);
    const bands = [...main().querySelectorAll("details.twc-cband")];
    for (const b of bands) {
      expect(b.className).not.toContain("twc-cband--frozen");
      expect(b.querySelector(".twc-cband__st")!.textContent).toMatch(/^Live/);
      expect(b.querySelector("p.body")!.textContent).not.toBe("");
      expect(b.querySelector("a[href^='/join?area=']")).toBeTruthy();
      expect(b.querySelector(".twc-pf-card.is-open")).toBeNull();
      expect(b.textContent).not.toMatch(/ambassador wanted|Coming soon(?!.*Moremembers)|Apply to lead it/);
    }
  });

  it("a member's card has her own line and a link to her page when the server sent them; the row ends with More members", () => {
    show(Constellations, { leads: {}, members: [{ ...ROSTER.members[1], line: "Hand-thrown tableware.", profile: "cleo-sample-12" }, ROSTER.members[2]] });
    const [nb, wq, sb] = [...main().querySelectorAll<HTMLElement>("details.twc-cband")];
    expect(within(nb).getByText("Hand-thrown tableware.")).toBeTruthy();
    expect(within(nb).getByRole("link", { name: /^View profile of Cleo Sample/ }).getAttribute("href")).toBe("/members/cleo-sample-12");
    expect(within(wq).queryByRole("link", { name: /View profile/ })).toBeNull();
    const last = (b: HTMLElement) => [...b.querySelectorAll(".twc-pf-card")].at(-1)!.textContent;
    expect(last(nb)).toBe("Moremembers++More North Brooklyn members are joining. Profiles are added as they finish their headshots.Coming soon");
    expect(wq.querySelector(".twc-pf-card")).not.toBeNull(); // her member's card
    expect(sb.textContent).not.toMatch(/Moremembers/); // no members yet, and live: no seats either
    expect(sb.querySelector(".twc-pf-card")).toBeNull();
  });

  // Owner's request, 2026-11-30: an opened band takes the screen, just under the header; closing it goes back.
  it("scrolls an opened band up under the header and returns to where the page was when closed; every band can open", async () => {
    const into = vi.fn();
    Element.prototype.scrollIntoView = into;
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const toggled = () => new Promise((r) => setTimeout(r, 0)); // a <details> fires "toggle" in a later task
    try {
      show(Constellations);
      const bands = [...main().querySelectorAll<HTMLDetailsElement>("details.twc-cband")];
      Object.defineProperty(window, "scrollY", { configurable: true, value: 640 });
      bands[0].open = true;
      await toggled();
      expect(into).toHaveBeenLastCalledWith(expect.objectContaining({ block: "start" }));
      expect(into.mock.contexts.at(-1)).toBe(bands[0]);
      Object.defineProperty(window, "scrollY", { configurable: true, value: 900 }); // scrolled while reading it
      // Any band can take the screen: opening Uptown folds North Brooklyn and moves to it.
      fireEvent.click(bands[3].querySelector("summary")!);
      await toggled();
      expect(bands.map((b) => b.open)).toEqual([false, false, false, true, false]);
      expect(into.mock.contexts.at(-1)).toBe(bands[3]);
      bands[3].open = false;
      await toggled();
      expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 640 })); // before the first band opened
    } finally {
      scrollTo.mockRestore();
      delete (Element.prototype as Partial<Element>).scrollIntoView;
      Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    }
  });

  it("folds a band before it closes, reopens it on a second click, and goes back to where the page was", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "requestAnimationFrame", "cancelAnimationFrame"] });
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const scrollBy = vi.fn();
    vi.stubGlobal("scrollBy", scrollBy);
    try {
      show(Constellations);
      const a = main().querySelector<HTMLDetailsElement>("details.twc-cband")!, tab = a.querySelector("summary")!;
      const folding = (d: HTMLDetailsElement) => d.open && d.hasAttribute("data-closing");
      a.open = true;
      fireEvent(a, new Event("toggle"));
      vi.advanceTimersByTime(100);
      expect(scrollBy).toHaveBeenCalledWith(expect.objectContaining({ behavior: "instant" }));
      fireEvent.wheel(window); // her own scroll stops the glide
      const calls = scrollBy.mock.calls.length;
      vi.advanceTimersByTime(800);
      expect(scrollBy).toHaveBeenCalledTimes(calls);
      fireEvent.click(tab);
      expect(folding(a)).toBe(true);
      vi.advanceTimersByTime(400);
      fireEvent.click(tab); // changed her mind
      expect(a.open && !folding(a)).toBe(true);
      fireEvent.click(tab);
      vi.advanceTimersByTime(400); // the first click's timer must not end this fold early
      expect(folding(a)).toBe(true);
      vi.advanceTimersByTime(200);
      expect(a.open).toBe(false);
      // Reopened while the page was gliding back, then closed for good: it still goes back to the first place.
      Object.defineProperty(window, "scrollY", { configurable: true, value: 640 });
      a.open = true;
      fireEvent(a, new Event("toggle"));
      vi.advanceTimersByTime(800);
      Object.defineProperty(window, "scrollY", { configurable: true, value: 900 });
      fireEvent.click(tab); // fold, starts gliding back to 640
      fireEvent.click(tab); // changed her mind while it glides
      vi.advanceTimersByTime(800);
      fireEvent.click(tab); // fold again for good
      vi.advanceTimersByTime(600);
      expect(scrollBy.mock.lastCall![0].top).toBe(-260); // 900 back to 640
      expect(a.open).toBe(false);
    } finally { vi.unstubAllGlobals(); vi.useRealTimers(); Object.defineProperty(window, "scrollY", { configurable: true, value: 0 }); }
  });

  it("sets the opened band's stop just under the header: the page's scroll-padding, with no margin of its own", () => {
    const css = readFileSync("src/app/twc-sections.css", "utf8");
    expect(css).toMatch(/\.twc-cband \{ scroll-margin-top: 0; \}/);
    expect(css).not.toMatch(/\.twc-cband \{[^}]*scroll-margin-top: [1-9]/);
    expect(readFileSync("src/app/twc.css", "utf8")).toMatch(/html \{ scroll-padding-top: var\(--twc-header-h\); \}/);
  });
});

describe("/membership", () => {
  // The Tiers spec (2026-12-07) §1: prices from plans.ts, the one place they live.
  // Prices as the owner set them on 2026-12-15: yearly only, three tiers.
  it("shows the three tiers at their yearly prices, with no Monthly switch and no Nonprofit tier", () => {
    show(Membership);
    expect([...main().querySelectorAll(".twc-arch__title")].map((h) => h.textContent)).toEqual(["Guest", "Member", "Business"]);
    expect([...main().querySelectorAll(".twc-arch__amt")].map((p) => p.textContent)).toEqual(["Free", "$85", "$145"]);
    expect([...main().querySelectorAll(".twc-arch__per")].map((p) => p.textContent)).toEqual(["always free", "per year", "per year"]);
    expect(screen.queryByRole("button", { name: /Monthly|Yearly/ })).toBeNull();
    expect(main().textContent).not.toMatch(/per month|Nonprofit|\$(25|220|250|295|450)\b/); // $45 is §2's guest workshop example
  });

  it("says membership is free until 1 January 2027 in New York, then drops the line", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-01T04:59:59Z"));
    try {
      show(Membership);
      expect(screen.getByText("Membership is free until 1 January 2027. Paid plans start that day.")).toBeTruthy();
      cleanup();
      now.mockReturnValue(Date.parse("2027-01-01T05:00:00Z"));
      show(Membership);
      expect(screen.queryByText(/Membership is free until/)).toBeNull();
    } finally {
      now.mockRestore();
    }
  });

  it("is in the Claude export's order: the arches, the price line and founding members, Donate, the fuller facts folded, the letter, the Star dictionary", () => {
    show(Membership);
    expect(main().textContent).toMatch(/One price in every constellation, billed yearly\. Paid membership starts 1 January 2027; nothing is charged before then\. Full refund within 14 days if you haven’t attended an included event\./);
    expect(within(main()).getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Guest", "Member", "Business", "Founding members", "Donate and support the Collective",
      "What each tier includes", "Events: included or ticketed", "Payment rules", "How joining works", "The Collective letter", "Our star dictionary"]);
    // Folded, but in the page: find in page and a search engine read them.
    const folds = [...main().querySelectorAll(".twc-folds details")] as HTMLDetailsElement[];
    expect(folds.map((d) => d.open)).toEqual([false, false, false, false]);
    expect(main().textContent).not.toMatch(/non-refundable|\$100/);
  });

  // Donations (owner's request, 2026-12-21): the server's HTML is the visitor's, so a visitor sees who may give and no form.
  it("tells a visitor that members can donate, not tax-deductible, with ways to join or log in, and offers no form", () => {
    show(Membership);
    const donate = within(main()).getByRole("region", { name: "Donate and support the Collective" });
    expect(donate.textContent).toMatch(/Members can give to support The Women’s Collective, from \$5 to \$1,000\. Donations are not tax-deductible\./);
    expect(within(donate).getByRole("link", { name: "Join" }).getAttribute("href")).toBe("/join");
    expect(within(donate).getByRole("link", { name: "log in" }).getAttribute("href")).toBe("/auth?next=%2Fmembership");
    expect(donate.textContent).toMatch(/Join or log in to donate\./);
    expect(within(donate).queryByRole("button")).toBeNull();
    expect(within(donate).queryByRole("radio")).toBeNull();
    expect(donate.textContent).not.toMatch(/deductible for|tax receipt|tax benefit/i);
  });

  it("opens a fold from its button, and from an address that names it", async () => {
    show(Membership);
    const button = screen.getByRole("button", { name: "Payment rules" });
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    cleanup();
    window.history.replaceState(null, "", "/#payment-title");
    try {
      show(Membership);
      const rules = screen.getByRole("region", { name: "Payment rules" });
      expect(rules.querySelector("details")!.open).toBe(true);
      expect(screen.getByRole("region", { name: "How joining works" }).querySelector("details")!.open).toBe(false);
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("words and targets the buttons as the spec's sign-up table (§6): Start free is the letter here, the paid ones open the join flow with the plan chosen", () => {
    show(Membership);
    for (const [name, href] of [["Start free", "#letter"], ["Become a Member", "/join?plan=member"], ["Go Business", "/join?plan=business"]]) {
      const a = within(main()).getByRole("link", { name: new RegExp(`^${name}`) });
      expect(a.getAttribute("href")).toBe(href);
      expect(a.className.split(" ")).toContain("twc-btn");
      expect(a.querySelector(".twc-arrow")).toBeNull(); // the canvas's arch pills carry no arrow
    }
    const letter = main().querySelector<HTMLElement>("section#letter")!;
    expect(within(letter).getByRole("heading", { name: "The Collective letter", level: 2 })).toBeTruthy();
    expect(within(letter).getByRole("form", { name: "Newsletter sign-up" })).toBeTruthy();
    expect(main().querySelector(".twc-arches")!.compareDocumentPosition(letter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("has the spec's tables: what each tier includes (§2) and events included or ticketed (§3)", () => {
    show(Membership);
    const includes = screen.getByRole("table", { name: "What each tier includes" });
    expect(within(includes).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["What she gets", "Guest", "Member", "Business"]);
    expect(within(includes).getAllByRole("rowheader")).toHaveLength(13);
    const directory = within(includes).getByRole("rowheader", { name: "Directory and chat rooms" }).closest("tr")!;
    expect([...directory.querySelectorAll("td")].map((c) => c.textContent)).toEqual(["No", "Her constellation’s directory, chat rooms and feed", "All constellations: citywide search and all chat rooms"]);
    const events = screen.getByRole("table", { name: "Events: included or ticketed" });
    expect(within(events).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Event", "Members", "Guests"]);
    expect(within(events).getAllByRole("rowheader")).toHaveLength(7);
  });

  it("stacks each table on a phone: every answer carries its column's name, and the roles that `display` would drop are explicit", () => {
    show(Membership);
    for (const table of screen.getAllByRole("table")) {
      const columns = within(table).getAllByRole("columnheader").slice(1).map((h) => h.textContent);
      for (const row of within(table).getAllByRole("row").slice(1)) expect([...row.querySelectorAll("td")].map((c) => c.dataset.col)).toEqual(columns);
      for (const el of table.querySelectorAll("thead, tbody, tr, th, td")) expect(el.getAttribute("role")).toBeTruthy();
    }
    const css = readFileSync(`${process.cwd()}/src/ui/table.css`, "utf8");
    expect(css).toMatch(/\.twc-ptable td::before \{ content: attr\(data-col\);/);
    expect(css).not.toMatch(/\.twc-ptable[^{]*\{[^}]*min-width: \d/); // nothing to scroll sideways
  });

  it("states the founding terms (§4) and the payment rules (§5), cancelling by the club's own address", () => {
    show(Membership);
    const founding = main().querySelector(".twc-founding")!;
    // Each of FOUNDING's facts, in the export's layout; nothing the export adds (every constellation's first 12, a locked price, $100).
    expect(FOUNDING).toHaveLength(7);
    for (const said of [/North Brooklyn Founding 50 and the first 12 Western Queens members are our Founding Members/, /Member access is free in 2027/, /A Founding badge/,
      /Registered by 31 December 2026\? In any constellation, you keep your free profile and map pin/, /If she upgrades in 2027, her free year simply becomes Business/,
      /From 2028, she chooses Member at \$85 a year or Business at \$145 a year/, /one free month of it in spring 2027, timed with the first All-Constellation Zoom/,
      /If you cancel and come back, you pay the standard price/]) expect(founding.textContent).toMatch(said);
    expect(founding.textContent).not.toMatch(/founder price|locked|every other constellation|as long as|\$100|\$295/);
    const payment = screen.getByRole("region", { name: "Payment rules" });
    expect(payment.textContent).toMatch(/Yearly plans only\./);
    expect(payment.textContent).not.toMatch(/Monthly|minimum/);
    expect(within(payment).getAllByRole("listitem")).toHaveLength(6);
    expect(payment.textContent).toMatch(/Cancelling: in her account settings, or by email to info@thewomenscollective\.club\./);
    expect(main().textContent).not.toMatch(/info@nbwc\.site/);
  });

  it("says how joining works: choose, apply, welcome; no checkout step", () => {
    show(Membership);
    const strip = screen.getByRole("region", { name: "How joining works" });
    expect(within(strip).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Choose", "Apply", "Welcome"]);
    expect(strip.textContent).toMatch(/an application is a request, not a confirmed place/i);
    expect(strip.textContent).not.toMatch(/\$|checkout|\bpay/i);
  });

  it("promises the members-only directory, never Google", () => {
    show(Membership);
    expect(main().textContent).not.toMatch(/Google/);
    expect(main().textContent).toMatch(/members-only directory/);
  });
});

describe("/leadership", () => {
  it("names leads only from the roster; every other seat is open", () => {
    show(Leadership, ROSTER);
    expect(screen.getByRole("heading", { level: 3, name: "Ann Example" })).toBeTruthy(); // the founder
    fireEvent.click(screen.getByRole("button", { name: "Western Queens Women’s Collective" }));
    expect(screen.getByRole("heading", { level: 2, name: "Western Queens Women’s Collective" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "Wren Example" })).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 3, name: "Open seat" })).toHaveLength(2);
    expect(screen.getAllByRole("link", { name: "Apply for this seat" })[0].getAttribute("href")).toBe(`/contact?${new URLSearchParams({ seat: "Programs Lead, Western Queens Women’s Collective" })}`);
  });

  // Below 1100px the team list sits under the portraits: a pick whose team starts above the screen brings its heading
  // into view (PUB-5); beside the list, nothing moves.
  const stacked = (on: boolean) => vi.stubGlobal("matchMedia", (q: string) => ({ matches: on && q === "(max-width: 1100px)", media: q }));
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("brings the picked team into view when it starts above the screen, and only then", async () => {
    stacked(true);
    show(Leadership, ROSTER);
    const team = screen.getByRole("heading", { level: 2, name: "Founder" }).parentElement!;
    const scrolled: unknown[] = [];
    team.scrollIntoView = (o?: unknown) => void scrolled.push(o);
    let top = -400;
    team.getBoundingClientRect = () => ({ top }) as DOMRect;
    fireEvent.click(screen.getByRole("button", { name: "Advisory Council" }));
    await vi.waitFor(() => expect(scrolled).toHaveLength(1));
    expect(scrolled[0]).toMatchObject({ block: "start" });
    top = 120;
    fireEvent.click(screen.getByRole("button", { name: "Awards Committee" }));
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
    expect(scrolled).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 2, name: "Awards Committee" })).toBeTruthy();
    // On the screen but under the sticky header (owner's decision, 2026-12-13: it sticks below 1100px too): scrolls.
    document.documentElement.style.scrollPaddingTop = "60px";
    try {
      top = 15;
      fireEvent.click(screen.getByRole("button", { name: "Advisory Council" }));
      await vi.waitFor(() => expect(scrolled).toHaveLength(2));
      top = 61;
      fireEvent.click(screen.getByRole("button", { name: "Awards Committee" }));
      await new Promise((r) => requestAnimationFrame(r));
      await new Promise((r) => requestAnimationFrame(r));
      expect(scrolled).toHaveLength(2);
    } finally {
      document.documentElement.style.scrollPaddingTop = "";
    }
  });

  it("beside the list (above 1100px) never scrolls, even with the team's heading above the screen", async () => {
    stacked(false);
    show(Leadership, ROSTER);
    const team = screen.getByRole("heading", { level: 2, name: "Founder" }).parentElement!;
    const scrolled: unknown[] = [];
    team.scrollIntoView = (o?: unknown) => void scrolled.push(o);
    team.getBoundingClientRect = () => ({ top: -400 }) as DOMRect;
    fireEvent.click(screen.getByRole("button", { name: "Awards Committee" }));
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
    expect(scrolled).toEqual([]);
    expect(screen.getByRole("heading", { level: 2, name: "Awards Committee" })).toBeTruthy();
  });

  it("closes on the Star dictionary, as the Claude export does", () => {
    show(Leadership, ROSTER);
    expect(within(main().lastElementChild as HTMLElement).getByRole("heading", { level: 2, name: "Our star dictionary" })).toBeTruthy();
  });

  it("keeps the founder's seat in place until the roster answers, saying nothing of who holds it", () => {
    vi.spyOn(rosterQuery as unknown as { queryFn: () => Promise<unknown> }, "queryFn").mockReturnValue(new Promise(() => {}));
    const Page = (Leadership as AnyRoute).options.component as React.ComponentType;
    renderWithQueries(<Page />, [viewer]);
    const seats = [...main().querySelectorAll(".twc-port")];
    expect(seats.map((f) => [f.querySelector("figcaption")!.textContent, f.querySelector("h3"), f.querySelector(".twc-port__ph")!.textContent])).toEqual([["Founder & CEO", null, ""]]);
    expect(seats[0].querySelector(".twc-port__wait")).not.toBeNull();
    expect(screen.queryByRole("link", { name: "Apply for this seat" })).toBeNull();
  });

  it("offers no lead's seat before the roster answers, since it may be taken", () => {
    vi.spyOn(rosterQuery as unknown as { queryFn: () => Promise<unknown> }, "queryFn").mockReturnValue(new Promise(() => {}));
    const Page = (Leadership as AnyRoute).options.component as React.ComponentType;
    renderWithQueries(<Page />, [viewer]);
    fireEvent.click(screen.getByRole("button", { name: "Western Queens Women’s Collective" }));
    expect(screen.getAllByRole("link", { name: "Apply for this seat" }).map((l) => new URL(l.getAttribute("href")!, "http://x").searchParams.get("seat"))).toEqual([
      "Programs Lead, Western Queens Women’s Collective", "Welcome Lead, Western Queens Women’s Collective"]);
  });

  it("says so when the roster can't be read, and Try again brings the founder", async () => {
    const read = vi.spyOn(rosterQuery as unknown as { queryFn: () => Promise<unknown> }, "queryFn").mockRejectedValue(new Refusal("No.", 403, "FORBIDDEN"));
    const Page = (Leadership as AnyRoute).options.component as React.ComponentType;
    renderWithQueries(<Page />, [viewer]);
    await screen.findByRole("button", { name: "Try again" });
    expect(main().textContent).toContain("We couldn’t load leaders right now.");
    expect(main().querySelector(".twc-port")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Advisory Council" })); // open seats don't wait for the roster
    expect(screen.getAllByRole("link", { name: "Apply for this seat" })).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "Founder" }));
    read.mockResolvedValue(ROSTER);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 3, name: "Ann Example" })).toBeTruthy();
  });

  it("with no roster names nobody", () => {
    show(Leadership);
    fireEvent.click(screen.getByRole("button", { name: "North Brooklyn Women Collective" }));
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Open seat", "Open seat", "Open seat"]);
  });

  it("lists the teams by their full names, Uptown and Downtown Manhattan apart, and says who the seats are for", () => {
    show(Leadership);
    expect(within(screen.getByRole("navigation", { name: "Meet the team" })).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Founder", "Advisory Council", "North Brooklyn Women Collective", "Western Queens Women’s Collective", "Brownstone Brooklyn Women’s Collective",
      "Uptown Manhattan Women’s Collective", "Downtown Manhattan Women’s Collective", "Emeritus Council", "Awards Committee"]);
    expect(main().textContent).toMatch(/Leadership seats are open to women who have been Business members for at least one year\./);
  });

  // Both Manhattan constellations have their lead (owner, 2026-12-16): hers is never offered, named or not.
  it.each(["Uptown", "Downtown"])("%s Manhattan: the lead's seat is held without her name, the Programs Lead's is open", (side) => {
    show(Leadership);
    const team = `${side} Manhattan Women’s Collective`;
    fireEvent.click(screen.getByRole("button", { name: team }));
    expect([...main().querySelectorAll(".twc-port")].map((f) => [f.querySelector("h3")!.textContent, f.querySelector("figcaption")!.textContent])).toEqual(
      [["Name kept private", "Constellation Lead"], ["Open seat", "Programs Lead"]]);
    expect(screen.getAllByRole("link", { name: "Apply for this seat" }).map((a) => a.getAttribute("href"))).toEqual(
      [`/contact?${new URLSearchParams({ seat: `Programs Lead, ${team}` })}`]);
  });

  it("shows a Manhattan lead's name once the roster gives it", () => {
    show(Leadership, { members: [], leads: { UP: "Una Example" } });
    fireEvent.click(screen.getByRole("button", { name: "Uptown Manhattan Women’s Collective" }));
    expect(screen.getByRole("heading", { level: 3, name: "Una Example" })).toBeTruthy();
  });

  it("shows the founder's portrait only beside her name", () => {
    show(Leadership, ROSTER);
    const portrait = () => main().querySelector(".twc-port__ph img")?.getAttribute("src") ?? null;
    expect(portrait()).toMatch(/natasa-founder/);
    fireEvent.click(screen.getByRole("button", { name: "Western Queens Women’s Collective" }));
    expect(portrait()).toBeNull();
    cleanup();
    show(Leadership);
    expect(portrait()).toBeNull();
  });

  // A seat whose holder hasn't agreed to be named is taken, never offered.
  it("keeps the founder and a lead unnamed without their consent, and offers no one their seat", () => {
    show(Leadership, { leads: { NB: "" }, members: [] });
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Name kept private"]);
    expect(screen.queryByRole("link", { name: "Apply for this seat" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "North Brooklyn Women Collective" }));
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Name kept private", "Open seat", "Open seat"]);
    expect(screen.getAllByRole("link", { name: "Apply for this seat" })).toHaveLength(2);
  });
});

// The canvas's invented people (its PEOPLE, PF_* fillers and roster) must never be drawn; the repo is public. No
// lead or founder either: their names depend on their consent (roster.json).
it("no canvas page source carries a member's or a sample person's name", () => {
  const dir = "src/app/canvas";
  const sources = [...readdirSync(dir).map((f) => join(dir, f)), "src/routes/constellations.tsx", "src/routes/leadership.tsx", "src/routes/membership.tsx"]
    .map((f) => readFileSync(f, "utf8")).join("\n");
  expect(sources).not.toMatch(/Nataša|Tuohy|Shauna|Tuso|Okafor|Lindqvist|Maya Ross|PF_FIRST|CHART_MEMBERS/);
});
