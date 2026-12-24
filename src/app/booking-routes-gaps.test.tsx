// @vitest-environment jsdom
// The booking pages' failed reads and Try again: /book, /book/<type>, /booking/<uid> (not-found and outage)
// and /embed/events.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";

vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route as BookRoute } from "@/routes/book";
import { Route as BookTypeRoute } from "@/routes/book_.$eventType";
import { Route as BookingRoute } from "@/routes/booking.$uid";
import { Route as EmbedRoute } from "@/routes/embed.events";
import type { CalEvent, EventList, PublicBooking, PublicEventType } from "@/features/cal/types";

afterEach(() => {
  cleanup();
  fake.reset();
  vi.restoreAllMocks();
});

const signedOut = { signedIn: false, member: false, admin: false, declined: false };
const seed: [unknown[], unknown][] = [[["viewer"], signedOut]];
const eventType: PublicEventType = {
  id: 1, slug: "t", title: "Headshot", description: null, lengthInMinutes: 30, seatsPerSlot: null, guestsAllowed: false, fields: [],
} as PublicEventType;
const booking: PublicBooking = {
  uid: "b1", seatUid: null, title: "Headshot", eventTypeId: 1, eventTypeSlug: "t",
  start: "2036-12-01T15:00:00.000Z", end: "2036-12-01T15:30:00.000Z", duration: 30, status: "accepted",
  location: null, hostName: null, attendeeName: "Rosa", timeZone: "UTC", guestsAllowed: false,
};
const event = (uid: string, title: string): CalEvent => ({
  uid, slug: uid, title, description: null, category: null, coverImageUrl: null, startTime: "2036-12-01T15:00:00.000Z",
  endTime: "2036-12-01T16:00:00.000Z", timeZone: "UTC", location: null, capacity: null, status: "SCHEDULED",
  host: { name: null, username: null }, goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [],
});
const list = (events: CalEvent[]): EventList => ({ events, total: events.length, categories: [], host: null });

describe("a seat given up in a group session", () => {
  it("stays on the page as cancelled, though Cal no longer has it", async () => {
    vi.spyOn(BookingRoute, "useParams").mockReturnValue({ uid: "b1" } as never);
    vi.spyOn(BookingRoute, "useSearch").mockReturnValue({ seat: "s1" } as never);
    vi.stubGlobal("fetch", async () => Response.json({ uid: "b1", seatUid: "s1" }));
    const Page = BookingRoute.options.component as React.ComponentType;
    renderWithQueries(<Page />, [...seed, [["cal", "booking", "b1", "s1", null], { ...booking, seatUid: "s1" }]]);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel booking" }));
    fake.results = [new Error("That booking wasn’t found."), new Error("That booking wasn’t found.")];
    fireEvent.click(within(await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"))).getByRole("button", { name: "Cancel booking" }));
    expect(await screen.findByText("Your booking is cancelled.")).toBeTruthy();
    expect(screen.getByText("This booking has been cancelled.")).toBeTruthy();
    expect(screen.queryByText(/We couldn’t find this booking/)).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("booking routes on a Cal outage", () => {
  it("/book says it couldn’t load the appointments and Try again loads them", async () => {
    vi.spyOn(BookRoute, "useSearch").mockReturnValue({} as never);
    vi.spyOn(BookRoute, "useLoaderData").mockReturnValue(undefined as never);
    fake.results = [new Error("The calendar isn’t responding."), [eventType]];
    const Page = BookRoute.options.component as React.ComponentType;
    renderWithQueries(<Page />, seed);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    const link = await screen.findByRole("link", { name: "Headshot" });
    expect(link.getAttribute("href")).toBe("/book/t");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("/book/<type> says it couldn’t load the appointment and Try again loads the booking flow", async () => {
    vi.spyOn(BookTypeRoute, "useParams").mockReturnValue({ eventType: "t" } as never);
    vi.spyOn(BookTypeRoute, "useSearch").mockReturnValue({} as never);
    vi.spyOn(BookTypeRoute, "useLoaderData").mockReturnValue(undefined as never);
    fake.results = [new Error("The calendar isn’t responding."), eventType];
    const Page = BookTypeRoute.options.component as React.ComponentType;
    renderWithQueries(<Page />, seed);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Headshot" })).toBeTruthy();
    expect(await screen.findByRole("combobox", { name: "Time zone" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("/booking/<uid> says a booking isn’t there, with a way to book, and no retry", async () => {
    vi.spyOn(BookingRoute, "useParams").mockReturnValue({ uid: "b1" } as never);
    vi.spyOn(BookingRoute, "useSearch").mockReturnValue({} as never);
    fake.results = [new Error("That booking wasn’t found.")];
    const Page = BookingRoute.options.component as React.ComponentType;
    renderWithQueries(<Page />, seed);
    expect(await screen.findByText(/We couldn’t find this booking\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Book a time" }).getAttribute("href")).toBe("/book");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("/booking/<uid> says a failed read couldn’t load and Try again loads the booking", async () => {
    vi.spyOn(BookingRoute, "useParams").mockReturnValue({ uid: "b1" } as never);
    vi.spyOn(BookingRoute, "useSearch").mockReturnValue({} as never);
    fake.results = [new Error("The calendar isn’t responding."), booking];
    const Page = BookingRoute.options.component as React.ComponentType;
    renderWithQueries(<Page />, seed);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Reschedule" })).toBeTruthy();
    expect(screen.getByText("Rosa")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("/embed/events says the calendar couldn’t load and Try again loads the list", async () => {
    vi.spyOn(EmbedRoute, "useSearch").mockReturnValue({} as never);
    vi.spyOn(EmbedRoute, "useLoaderData").mockReturnValue(undefined as never);
    fake.results = [new Error("The calendar isn’t responding."), list([event("e1", "Supper club")])];
    const Page = EmbedRoute.options.component as React.ComponentType;
    renderWithQueries(<Page />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    const link = await screen.findByRole("link", { name: /Supper club/ });
    expect(link.getAttribute("href")).toBe("/events/e1");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});
