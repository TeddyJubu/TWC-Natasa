// @vitest-environment jsdom
// Two UI controls the audit found asserted for presence only: the calendar's category filter pills, and the home
// page's profile-slider Previous/Next buttons.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";

vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/calendar-feed/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/events/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/roster/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/member-count/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs,
  useNavigate: () => navigate,
}));

import { Route as CalendarRoute } from "@/routes/_authenticated/calendar";
import { Route as HomeRoute } from "@/routes/index";
import type { CalEvent } from "@/features/cal/types";
import type { RosterMember } from "@/features/roster/queries";

const CalendarPage = CalendarRoute.options.component as React.ComponentType;
const HomePage = HomeRoute.options.component as React.ComponentType;
vi.spyOn(CalendarRoute, "useRouteContext").mockReturnValue({ user: { id: "u1", name: "Rosa", email: "u1@x.test" } } as never);
const calendarSearch = vi.spyOn(CalendarRoute, "useSearch");
vi.spyOn(CalendarRoute, "useNavigate").mockReturnValue(navigate as never);

beforeEach(() => {
  navigate.mockReset();
  calendarSearch.mockReturnValue({ month: "2026-12" } as never);
});
afterEach(() => {
  cleanup();
  fake.reset();
});

const event = (uid: string, title: string, category = "Coffee"): CalEvent => ({
  uid, slug: uid, title, description: null, category, coverImageUrl: null, startTime: "2026-12-05T15:00:00.000Z", endTime: "2026-12-05T15:00:00.000Z",
  timeZone: "America/New_York", location: "Astoria", capacity: null, status: "SCHEDULED", host: { name: "Host", username: "twc" },
  goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [],
});

describe("/calendar category filter", () => {
  const month = { events: [event("e1", "Coffee Connections")], total: 1, categories: ["Coffee", "Wellness"], host: "Host" };
  const seed: [unknown[], unknown][] = [
    [["viewer"], { signedIn: true, member: true, admin: false }],
    [["profile", "u1"], { profile: { full_name: "Rosa", status: "approved", catalogue_number: 1 }, avatarUrl: undefined }],
    [["calendar-feed", "u1"], { on: false, since: null }],
    [["cal", "member-events", { tab: "all", month: "2026-12", take: 100 }], month],
    [["cal", "member-events", { tab: "all", month: "2026-12", take: 100, category: "Coffee" }], month],
  ];

  it("clicking a category pill sets the category in the search, and All clears it", async () => {
    renderWithQueries(<CalendarPage />, seed);
    const filters = await screen.findByRole("group", { name: "Browse by category" });
    const coffee = within(filters).getByRole("button", { name: "Coffee" });
    expect(coffee.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(coffee);
    expect(navigate).toHaveBeenCalledTimes(1);
    const first = navigate.mock.calls[0]![0] as { search: (prev: object) => object };
    expect(first.search({ month: "2026-12" })).toEqual({ month: "2026-12", category: "Coffee" });
    cleanup();

    navigate.mockClear();
    calendarSearch.mockReturnValue({ month: "2026-12", category: "Coffee" } as never);
    renderWithQueries(<CalendarPage />, seed);
    const active = await screen.findByRole("group", { name: "Browse by category" });
    expect(within(active).getByRole("button", { name: "Coffee" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(active).getByRole("button", { name: "All" }));
    expect(navigate).toHaveBeenCalledTimes(1);
    const cleared = navigate.mock.calls[0]![0] as { search: (prev: object) => object };
    expect(cleared.search({ month: "2026-12", category: "Coffee" })).toEqual({ month: "2026-12", category: undefined });
  });
});

describe("home profile slider arrows", () => {
  const person = (name: string, hood: string, constellation: RosterMember["constellation"], extra: Partial<RosterMember> = {}): RosterMember =>
    ({ name, hood, constellation, photo: `/media/roster/${name.toLowerCase().replace(/ /g, "-")}.webp`, ...extra });
  const ROSTER = {
    members: [
      person("Ada Example", "Greenpoint", "NB", { role: "Potter", business: "Clay Co" }),
      person("Bea Sample", "Greenpoint", "NB"),
      person("Cy Placeholder", "Williamsburg", "NB", { role: "Florist" }),
    ],
    leads: { WQ: "Eve Testcase" },
  };

  it("Next profiles and Previous profiles scroll the row by 80% of its width", () => {
    renderWithQueries(<HomePage />, [[["roster"], ROSTER]]);
    const row = screen.getByRole("region", { name: "North Brooklyn member profiles" });
    const scrollBy = vi.fn();
    Object.assign(row, { scrollBy });
    Object.defineProperty(row, "clientWidth", { value: 500, configurable: true });
    const slider = within(row.parentElement!);
    fireEvent.click(slider.getByRole("button", { name: "Next profiles" }));
    expect(scrollBy).toHaveBeenNthCalledWith(1, { left: 400, behavior: "auto" });
    fireEvent.click(slider.getByRole("button", { name: "Previous profiles" }));
    expect(scrollBy).toHaveBeenNthCalledWith(2, { left: -400, behavior: "auto" });
  });
});
