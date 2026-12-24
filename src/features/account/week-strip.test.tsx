// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import type { EventRow } from "@/features/events/queries";
import type { OwnLexicon } from "@/features/lexicon/prompts";
import type { Profile } from "@/features/members/queries";
import { renderWithQueries } from "@/test/dom";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/events/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));

import { WeekStrip } from "./WeekStrip";
import { weekOf, weekRange } from "./week";

afterEach(cleanup);

describe("the week's days", () => {
  it("run Monday to Sunday around any day, over a month, a year and a clock change", () => {
    const week = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"];
    for (const day of week) expect(weekOf(day)).toEqual(week);
    expect(weekRange(week)).toBe("Dec 14 – 20");
    expect(weekRange(weekOf("2027-01-01"))).toBe("Dec 28 – Jan 3");
    expect(weekOf("2026-11-01")).toEqual(["2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30", "2026-10-31", "2026-11-01"]);
  });
});

const profile = { id: "u1", full_name: "Rosa Diaz", role_title: "Baker", neighborhood: "Astoria", avatar_path: "u1/a.png" } as Profile;
const lexicon = (full = false): OwnLexicon => ({
  answers: { looking_for: { kind: "line", text: "Shops" } }, visibility: {} as OwnLexicon["visibility"], cardPrompts: [], currently: "", tier: "member", founding: false, ambassador: false,
  star: { points: { cover: true, story: full, business: full, favorites: full, looking: true }, lit: full ? 5 : 2, full },
});
const ev = (id: string, starts_at: string, more: Partial<EventRow> = {}): EventRow =>
  ({ id, slug: id, full: false, title: `Event ${id}`, description: "", location: "The Hall, 1 Main St", mode: null, neighborhood: "Astoria", starts_at, kind: "gathering", ...more });
const book = (pending: number) => ({ visibility: "members", open: true, pending: Array.from({ length: pending }, (_, i) => ({ id: i })), approved: [], declined: [], written: [] });

function week(events: EventRow[], { going = [], waiting = [], pending = 0, full, now = "2026-12-19T03:00:00Z" }: { going?: string[]; waiting?: string[]; pending?: number; full?: boolean; now?: string } = {}) {
  return renderWithQueries(<WeekStrip userId="u1" profile={profile} lexicon={lexicon(full)} now={new Date(now)} />, [
    [["events"], events], [["rsvps", "u1", "plans"], [...going.map((eventId) => ({ eventId, status: "GOING", waitlisted: false })), ...waiting.map((eventId) => ({ eventId, status: null, waitlisted: true }))]],
    [["viewer"], { signedIn: true, member: true, admin: false }],
    [["guestbook", "own", "u1"], book(pending)], [["market", "own", "u1"], { items: [{}, {}], visibility: "members", limit: 6, offers: false }],
    [["intros", "u1", "Astoria"], [{ id: "a", neighborhood: "Astoria" }, { id: "b", neighborhood: "Sunnyside" }]],
  ]);
}
const day = (n: string) => within([...document.querySelectorAll<HTMLElement>(".me-day")].find((d) => d.querySelector("b")!.textContent === n)!);
const todo = () => document.querySelector(".me-todo p:nth-of-type(2)")?.textContent;

describe("This week", () => {
  it("says she is on a waitlist instead of asking for an RSVP, and a full day keeps hers and counts the rest", () => {
    week([ev("a", "2026-12-19T15:00:00Z"), ev("b", "2026-12-19T17:00:00Z"), ev("c", "2026-12-19T23:00:00Z"), ...["d", "e", "f", "g"].map((id, i) => ev(id, `2026-12-22T1${i + 4}:00:00Z`))], { waiting: ["c", "g"] });
    expect(day("19").getAllByRole("heading").map((h) => h.textContent)).toEqual(["Event a", "Event c"]);
    expect(day("19").getByText("On the waitlist")).toBeTruthy();
    expect(day("19").getAllByText("RSVP →")).toHaveLength(1);
    expect(day("19").getByRole("link", { name: /^\+1 more/ }).getAttribute("href")).toBe("#events");
    const after = within(document.querySelector<HTMLElement>(".me-after")!);
    expect(after.getAllByRole("listitem").at(-1)!.textContent).toContain("You’re on the waitlist");
    expect(after.getByRole("link", { name: /^\+1 more/ })).toBeTruthy();
  });

  // 10 PM on Friday the 18th in New York is already Saturday in UTC.
  it("goes by New York's day: today is marked, an event sits on its own day there, and later ones come after", () => {
    week([ev("a", "2026-12-20T01:30:00Z"), ev("b", "2026-12-23T23:00:00Z"), ev("c", "2026-12-24T02:00:00Z"), ev("d", "2026-12-26T18:00:00Z")], { going: ["a", "c"] });
    expect(document.querySelector(".me-day--today b")!.textContent).toBe("18");
    expect(day("19").getByRole("link", { name: "Event a" }).getAttribute("href")).toBe("/events/a");
    expect(day("19").getByText("8:30 PM")).toBeTruthy();
    expect(day("19").getByText(/The Hall · Astoria/)).toBeTruthy();
    expect(day("19").getByText("✓ Going")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Next · Wed 23" }).getAttribute("href")).toBe("#events");
    const after = within(document.querySelector<HTMLElement>(".me-after")!);
    expect(after.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["6 PMEvent b", "9 PMEvent c✓ You’re going"]);
  });

  it("offers the RSVP, under Events, on one she hasn't answered, and says nothing is next when nothing is", () => {
    week([ev("a", "2026-12-20T01:30:00Z")]);
    expect(day("19").getByRole("link", { name: "RSVP → to Event a, under Events" }).getAttribute("href")).toBe("#events");
    expect(document.querySelector(".me-after")).toBeNull();
  });

  it("gives today the one thing worth doing: a note, then her star, then nothing", () => {
    week([], { pending: 2 });
    expect(todo()).toBe("Read 2 notes waiting in your guestbook.");
    cleanup();
    week([]);
    expect(todo()).toBe("Answer a question and light My story.");
    cleanup();
    week([], { full: true });
    expect(todo()).toBeUndefined();
  });

  it("counts what waits on her, each with its way there", () => {
    week([], { pending: 1 });
    expect([...document.querySelectorAll(".me-counts a")].map((a) => [a.getAttribute("href"), a.textContent])).toEqual([
      ["#guestbook", "1Guestbookto approve"], ["#market", "2/6Marketlistings"], ["#introductions", "1Introsfrom Astoria"],
    ]);
  });
});
