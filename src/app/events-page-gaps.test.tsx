// @vitest-environment jsdom
// /events: the program's outage Try again, and the past events' Show more (next page, a failed page and its retry).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { fake } from "@/test/fake-fns";
import { Route, type EventsLoad } from "@/routes/events";
import type { EventsSearch } from "@/routes/events";
import type { CalEvent, EventList } from "@/features/cal/types";

const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const event = (uid: string, title: string, over: Partial<CalEvent> = {}): CalEvent => ({
  uid, slug: uid, title, description: null, category: "Supper", coverImageUrl: null, startTime: future(3), endTime: future(4),
  timeZone: "America/New_York", location: "Astoria", capacity: null, status: "SCHEDULED", host: { name: "Host", username: "twc" },
  goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [], ...over,
});
const page = (events: CalEvent[], total = events.length): EventList => ({ events, total, categories: ["Supper", "Coffee"], host: "Host" });
const pastEvent = (uid: string, title: string, day: string): CalEvent =>
  event(uid, title, { startTime: `${day}T15:00:00.000Z`, endTime: `${day}T16:00:00.000Z`, timeZone: "UTC" });

let search: EventsSearch;
let loaderData: EventsLoad | undefined;
beforeEach(() => {
  search = {};
  loaderData = undefined;
  vi.spyOn(Route, "useSearch").mockImplementation(() => search as never);
  vi.spyOn(Route, "useLoaderData").mockImplementation(() => loaderData as never);
});
afterEach(() => {
  cleanup();
  fake.reset();
  vi.restoreAllMocks();
});
const Page = Route.options.component as React.ComponentType;
// The nav asks who is looking; a signed-out answer keeps these tests about the calendar's own fetches.
const renderPage = () => renderWithQueries(<Page />, [[["viewer"], { signedIn: false, member: false, admin: false, declined: false }]]);

describe("/events gaps", () => {
  it("with the program down, Try again reads the calendar again and brings the cards", async () => {
    loaderData = { past: page([]) };
    fake.results = [new Error("The calendar isn’t responding."), page([event("e1", "Supper again")])];
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    const card = await screen.findByRole("link", { name: /^Supper again/ });
    expect(card.getAttribute("href")).toBe("/events/e1");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  const first = [pastEvent("p1", "December supper", "2026-12-20"), pastEvent("p2", "Holiday tea", "2026-12-18")];
  const more = [pastEvent("p3", "Autumn walk", "2026-12-16"), pastEvent("p4", "Late harvest", "2026-12-15"), pastEvent("p5", "First snow", "2026-12-14")];

  it("loads the next page of past events with Show more", async () => {
    loaderData = { upcoming: page([]), past: page(first, 5) };
    fake.results = [page(more, 5)];
    renderPage();
    expect(screen.getByText("December supper")).toBeTruthy();
    expect(screen.queryByText("Autumn walk")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("Autumn walk")).toBeTruthy();
    expect(screen.getByText("First snow")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    expect(fake.calls).toEqual([["calEventsFn", { tab: "past", take: 100, skip: 2 }]]);
  });

  it("a failed Show more says so and Try again loads the rest", async () => {
    loaderData = { upcoming: page([]), past: page(first, 5) };
    fake.results = [new Error("The calendar isn’t responding."), page(more, 5)];
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("We couldn’t load more events.")).toBeTruthy();
    expect(screen.getByText("December supper")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Autumn walk")).toBeTruthy();
    expect(screen.queryByText("We couldn’t load more events.")).toBeNull();
    expect(fake.calls.map((c) => (c[1] as { skip?: number }).skip)).toEqual([2, 2]);
  });
});
