// @vitest-environment jsdom
// The membership arches' benefit lines (owner's request, 2026-12-14; the lines as the owner's arches word them, 2026-12-15): each is a native <details> that opens onto one
// sentence, and the key words in it lead to the page where she does that thing. Every link is checked against the app's
// own route tree, its search against that route's own `validateSearch`, and its #card against the page that draws it.
import { readFileSync } from "node:fs";
import type { AnyRoute } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { getRouter } from "@/router";
import { isPinOpen } from "@/server/pin-open";
import { Arches } from "./canvas/Arches";
import { isSignedInPage } from "./security-headers";

/** Each tier's lines in order, and where the words in each line's sentence lead. */
const LINES: Record<string, [line: string, links: [words: string, href: string][]][]> = {
  Guest: [
    ["Newsletter and public calendar", [["the letter", "#letter"], ["the calendar", "/events"]]],
    ["Basic profile: name, photo, business", [["your account", "/account"]]],
    ["Your constellation’s members in the directory", [["the directory", "/directory"]]],
    ["One free Coffee Connection or happy hour, by member invite", [["what’s coming up", "/events"]]],
    ["Workshops and panels at guest price", [["any panel or workshop", "/events"]]],
    ["Headshot at 67 West, $20", [["ask us", "/contact"]]], // a newsletter-only Guest has no approved account to book from
  ],
  Member: [
    ["Full profile and card in the directory", [["fill in your profile", "/account"]]],
    ["Professional headshot included", [["ask for it", "/account#headshot"]]],
    ["The whole directory, and your constellation’s chat rooms and feed", [["directory", "/directory"], ["the chat rooms", "/rooms"], ["the news feed", "/feed"]]],
    ["Monthly Constellation Zoom, complimentary", [["ask to host", "/zoom"]]],
    ["Coffee Connections, happy hours and meetups included", [["Every social", "/events"], ["ask to host one", "/events/host"]]],
    ["One shareable article a month", [["an article", "/my-articles?edit=new"]]],
    ["Member spotlight on rotation", [["profile", "/account#lexicon"]]],
    ["Member price on workshops and panels", [["panels and hands-on workshops", "/events"]]],
    ["Apply to speak, host or pitch an idea", [["panel topic or a workshop", "/events/propose"], ["host an event", "/events/host"]]],
    ["Member perks and selling in the Market", [["your market", "/account#market"]]],
    ["Bring a guest to a Coffee Connection or Happy Hour", [["Invite a friend", "/calendar"]]],
  ],
  Business: [
    ["Everything in Member, in every constellation", [["see what’s on", "/events"]]],
    ["The chat rooms of every constellation", [["the chat rooms", "/rooms"]]],
    ["Gold ribbon, placed first in search, lead form, profile stats", [["your account", "/account#leads"]]],
    ["Quarterly All-Constellation Zoom", [["the members’ calendar", "/calendar"]]],
    ["Two articles a month, plus one newsletter feature each quarter", [["two articles", "/my-articles?edit=new"]]],
    ["Your yearly spotlight, on the date you choose", [["the contact form", "/contact"], ["your profile", "/account#lexicon"]]],
    ["Four free workshop tickets a year", [["ask us", "/contact"]]],
    ["One headshot refresh a year", [["ask for a session", "/account#headshot"]]],
    ["Post your own offers, plus 15% off Collective Services", [["your market", "/account#market"]]],
    ["Priority to speak or host", [["pitches", "/events/propose"], ["offers to host", "/events/host"]]],
    ["A path to leadership", [["the leadership page", "/leadership"], ["the contact form", "/contact"]]],
  ],
};

const router = getRouter();
const routeAt = (path: string) => (router.getMatchedRoutes(path) as unknown as [unknown, unknown, AnyRoute | undefined])[2];
const hrefs = [...new Set(Object.values(LINES).flat().flatMap(([, links]) => links.map(([, href]) => href)))];
const urlOf = (href: string) => new URL(href, "https://twc.test/membership");

const lines = (tier: string) => {
  const arch = screen.getByRole("heading", { name: tier }).closest<HTMLElement>(".twc-arch")!;
  return within(arch).getAllByRole("listitem");
};

beforeEach(() => { renderWithQueries(<Arches />); });
afterEach(cleanup);

describe("the arches' benefit lines", () => {
  it.each(Object.entries(LINES))("%s: every line opens onto one sentence, its key words linked", (tier, expected) => {
    const items = lines(tier);
    expect(items.map((li) => li.querySelector("summary")!.textContent)).toEqual(expected.map(([line]) => line));
    items.forEach((li, i) => {
      const details = li.querySelector("details")!;
      expect([...li.children]).toEqual([details]);
      expect(details.open).toBe(false);
      expect([...details.children].map((el) => el.tagName)).toEqual(["SUMMARY", "P"]); // native: the summary is its first child
      expect(details.querySelector("summary a, summary button")).toBeNull();
      const sentence = details.querySelector("p")!;
      expect(sentence.textContent).toMatch(/^[A-Z4][^.]*\.$/); // one sentence, its only full stop the last
      expect([...sentence.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual(expected[i]![1]);
    });
  });

  it("marks a line that opens with a ringed + that nothing reads out", () => {
    for (const summary of document.querySelectorAll(".twc-arch summary")) expect(summary.querySelectorAll(".ui-disc--ring[aria-hidden]")).toHaveLength(1);
  });

  it("opens its sentence below the line, never pulled up under it, so a tap meant to close it can't follow a link (Devin, #357)", () => {
    const css = readFileSync("src/app/twc-sections.css", "utf8");
    const rules = [...css.matchAll(/\.twc-arch details p \{([^}]*)\}/g)].map((m) => m[1]);
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(rule).not.toMatch(/margin(-top)?:\s*-/);
  });
  it("states no price in a sentence, and none of the prototype's claims the site doesn't keep", () => {
    for (const p of document.querySelectorAll(".twc-arch details p")) expect(p.textContent).not.toMatch(/\$|Google|non-refundable/i);
  });
});

describe("the arches' own words (the owner's prototype, 2026-12-16)", () => {
  it("says who each tier is for, marks Business, and that plans are billed yearly, with the refund promise left alone", () => {
    expect(screen.getByText("Membership 2027")).toBeTruthy();
    expect([...document.querySelectorAll(".twc-arch__k")].map((k) => k.textContent)).toEqual(["Curious? Start here", "Your constellation", "The whole city"]);
    expect([...document.querySelectorAll(".twc-arch__badge")].map((b) => [b.textContent, b.closest(".twc-arch")!.querySelector("h3")!.textContent])).toEqual([["Most promotion", "Business"]]);
    expect(screen.getByText("Billed yearly")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/refundable/i);
  });
});

describe("where the words lead", () => {
  it.each(hrefs.filter((href) => !href.startsWith("#")))("%s is a page of the site that reads what the link hands it", (href) => {
    const { pathname, searchParams, hash } = urlOf(href);
    const route = routeAt(pathname);
    expect(route?.fullPath, href).toBe(pathname); // its own route, never the catch-all or a $slug that happens to match
    const search = Object.fromEntries(searchParams);
    if (Object.keys(search).length) expect((route!.options.validateSearch as (raw: object) => object)(search)).toMatchObject(search);
    if (hash) {
      const cards = ["account/LexiconSection", "account/HeadshotBooking", "leads/LeadsSection", "market/MarketSection"].map((f) => readFileSync(`src/features/${f}.tsx`, "utf8")).join("\n");
      expect(cards).toMatch(new RegExp(`<(?:Chapter|Letter|Section)\\s+id="${hash.slice(1)}"`));
    }
  });

  // A visitor gets sign-in (with `next` back to the page) on the members' pages, and while the site's PIN is on every
  // ask that needs no account is open without it, and her own /account (2026-12-30); the rest answer with the PIN page (src/app/router/open-home.test.tsx).
  it("asks a visitor to sign in only where the page is the members', and leaves the asks open before launch", () => {
    const paths = [...new Set(hrefs.filter((href) => !href.startsWith("#")).map((href) => urlOf(href).pathname))];
    expect(paths.filter(isSignedInPage).sort()).toEqual(["/account", "/calendar", "/directory", "/feed", "/my-articles", "/rooms", "/zoom"]);
    expect(paths.filter(isPinOpen).sort()).toEqual(["/account", "/contact", "/events/host", "/events/propose"]);
  });
});
