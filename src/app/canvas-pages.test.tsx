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
  return renderWithQueries(<Page />, [viewer, [["roster"], roster]]);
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
  it("draws the five bands, and a band's cards are its roster members (the founder leads it, as on the canvas, with no card)", () => {
    show(Constellations, ROSTER);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Five Constellations");
    const bands = [...main().querySelectorAll("details.twc-cband")];
    expect(bands.map((b) => b.querySelector(".twc-cband__name")!.textContent)).toEqual(
      ["North Brooklyn", "Western Queens", "Brownstone Brooklyn", "Uptown Manhattan", "Downtown Manhattan"]);
    const nb = within(bands[0] as HTMLElement);
    expect(nb.getByAltText("Cleo Sample").getAttribute("src")).toBe("/media/roster/cleo.webp");
    expect(nb.getByText("Kiln")).toBeTruthy();
    expect(nb.queryByAltText("Ann Example")).toBeNull();
    expect(nb.getByRole("link", { name: /^Join North Brooklyn/ }).getAttribute("href")).toBe("/join");
    expect(within(bands[1] as HTMLElement).getByText(/Wren Example/)).toBeTruthy(); // "Led by", from roster.leads
  });

  it("with no roster draws open seats only where a constellation isn't live, and names nobody", () => {
    show(Constellations);
    expect(main().querySelectorAll(".twc-pf-card.is-open")).toHaveLength(6);
    expect(main().querySelector(".twc-pf-card:not(.is-open)")).toBeNull();
    expect(main().querySelector("img[src^='/media/roster/']")).toBeNull();
  });

  // Owner's request, 2026-11-30: an opened band takes the screen, just under the header; closing it goes back.
  it("scrolls an opened band up under the header, keeps one open at a time, and on closing returns to where the page was", async () => {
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
      bands[3].open = true;
      await toggled();
      expect(bands.map((b) => b.open)).toEqual([false, false, false, true, false]);
      expect(into.mock.contexts.at(-1)).toBe(bands[3]);
      expect(scrollTo).not.toHaveBeenCalled(); // closing North Brooklyn for it was no request to go back
      bands[3].open = false;
      await toggled();
      expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 640 })); // before the first band opened
      // A band closed for another one is reopened before that close's toggle event arrives.
      bands[1].open = true;
      await toggled();
      bands[2].open = true;
      await toggled(); // Brownstone Brooklyn's toggle ran and closed Western Queens; that close's event is still queued
      expect(bands[1].open).toBe(false);
      bands[1].open = true; // reopened at once
      await toggled();
      await toggled();
      expect(into.mock.contexts.at(-1)).toBe(bands[1]); // handled as an open, not ignored as the quiet close
      expect(bands.filter((b) => b.open)).toEqual([bands[1]]);
    } finally {
      scrollTo.mockRestore();
      delete (Element.prototype as Partial<Element>).scrollIntoView;
      Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    }
  });

  it("folds a band before it closes, reopens it on a second click, and folds it when another opens", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "requestAnimationFrame", "cancelAnimationFrame"] });
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const scrollBy = vi.fn();
    vi.stubGlobal("scrollBy", scrollBy);
    try {
      show(Constellations);
      const [a, b] = main().querySelectorAll<HTMLDetailsElement>("details.twc-cband"), tab = a.querySelector("summary")!;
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
      fireEvent.click(tab);
      b.open = true;
      fireEvent(b, new Event("toggle"));
      expect([folding(a), folding(b)]).toEqual([true, false]);
      vi.advanceTimersByTime(600);
      expect([a.open, b.open, a.hasAttribute("data-closing")]).toEqual([false, true, false]);
      // Reopened while the page was gliding back, then closed for good: it still goes back to the first place.
      vi.advanceTimersByTime(800);
      Object.defineProperty(window, "scrollY", { configurable: true, value: 589 });
      const bTab = b.querySelector("summary")!;
      fireEvent.click(bTab);
      fireEvent.click(bTab);
      vi.advanceTimersByTime(800);
      fireEvent.click(bTab);
      vi.advanceTimersByTime(600);
      expect(scrollBy.mock.lastCall![0].top).toBe(-589);
      expect(b.open).toBe(false);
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
  it("shows the canvas's four tiers, opens on Yearly, and Monthly switches the prices", () => {
    show(Membership);
    const amounts = () => [...main().querySelectorAll(".twc-arch__amt")].map((p) => p.textContent);
    expect(amounts()).toEqual(["$0", "$200", "$435", "$220"]);
    fireEvent.click(screen.getByRole("button", { name: "Monthly" }));
    expect(screen.getByRole("button", { name: "Monthly" }).getAttribute("aria-pressed")).toBe("true");
    expect(amounts()).toEqual(["$0", "$20", "$40", "$220"]);
  });

  it("sends the paid tiers to plain /join and the free one to the letter's own signup, on this page", () => {
    show(Membership);
    for (const [name, href] of [["Get the newsletter", "#letter"], ["Become a member", "/join"], ["Promote my business", "/join"], ["Apply", "/join"]]) {
      const a = within(main()).getByRole("link", { name });
      expect(a.getAttribute("href")).toBe(href);
      expect(a.className.split(" ")).toContain("twc-btn");
    }
    // The letter is here, below the arches, with its email-only signup: she never leaves for the home page.
    const letter = main().querySelector<HTMLElement>("section#letter")!;
    expect(within(letter).getByRole("heading", { name: "The Collective letter", level: 2 })).toBeTruthy();
    expect(within(letter).getByRole("textbox", { name: /email/i })).toBeTruthy();
    expect(within(letter).getByRole("form", { name: "Newsletter sign-up" })).toBeTruthy();
    expect(main().querySelector(".twc-arches")!.compareDocumentPosition(letter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says how joining works in three steps, with no price, date, duration or payment", () => {
    show(Membership);
    const strip = screen.getByRole("region", { name: "How joining works" });
    expect(within(strip).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Apply", "We review", "Welcome"]);
    expect(within(strip).getAllByRole("listitem").map((li) => li.querySelector("p")!.textContent)).toEqual([
      "One form, about you and your work.",
      "Every application is read by a person. We reply by email.",
      "A welcome email, then your member card, events and the members’ directory.",
    ]);
    expect(strip.textContent).not.toMatch(/\$|\d{4}|\bdays?\b|\bweeks?\b|\bmonths?\b|\bpa(y|id)|\bfees?\b|\bprices?\b|\bfree\b/i);
    expect(main().querySelector(".twc-arches")!.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("promises the members-only directory, never Google, and only the saving it gives", () => {
    show(Membership);
    expect(main().textContent).not.toMatch(/Google/);
    expect(main().textContent).toMatch(/Your profile in the members-only directory/);
    expect(screen.getByRole("button", { name: "Yearly, save up to two months" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Monthly" }));
    expect(main().textContent).toMatch(/\$220per year, yearly only/);
  });
});

describe("/leadership", () => {
  it("names leads only from the roster; every other seat is open", () => {
    show(Leadership, ROSTER);
    expect(screen.getByRole("heading", { level: 3, name: "Ann Example" })).toBeTruthy(); // the founder
    fireEvent.click(screen.getByRole("button", { name: "Western Queens" }));
    expect(screen.getByRole("heading", { level: 2, name: "Western Queens" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "Wren Example" })).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 3, name: "Open seat" })).toHaveLength(2);
    expect(screen.getAllByRole("link", { name: "Apply for this seat" })[0].getAttribute("href")).toBe("/contact");
  });

  it("with no roster names nobody", () => {
    show(Leadership);
    fireEvent.click(screen.getByRole("button", { name: "North Brooklyn" }));
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Open seat", "Open seat", "Open seat"]);
  });

  // A seat whose holder hasn't agreed to be named is taken, never offered.
  it("keeps the founder and a lead unnamed without their consent, and offers no one their seat", () => {
    show(Leadership, { leads: { NB: "" }, members: [] });
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Name kept private"]);
    expect(screen.queryByRole("link", { name: "Apply for this seat" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "North Brooklyn" }));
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
