// @vitest-environment jsdom
// /admin/appointments through the app's real router, guards and page: the bookings list (filter pills and pager), the
// business switcher, and creating, editing and closing an appointment type (EventTypeEditor -> Cal).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { chooseValue } from "@/test/dom";
import { closeApp, openApp, quietConsole, server } from "@/test/app-router";
import type { AdminBooking, EditableEventType } from "@/features/cal/types";

vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig<object>()));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig<object>()));
vi.mock("@/features/admin/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig<object>()));
vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig<object>()));
vi.mock("@/features/notifications/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig<object>()));

const USER = { id: "admin1", email: "natasa@x.test", name: "Natasa Admin" };
const BUSINESS = "The Women’s Collective";

const booking = (over: Partial<AdminBooking> = {}): AdminBooking => ({
  uid: "b1", title: "Headshot session", start: "2099-01-08T15:00:00.000Z", end: "2099-01-08T15:30:00.000Z", status: "accepted", location: "Studio",
  eventTypeSlug: "headshot", cancellationReason: null, attendees: [{ name: "Ada", email: "ada@x.test", timeZone: "America/New_York", notes: null }], guests: [],
  ...over,
});

const eventType = (over: Partial<EditableEventType> = {}): EditableEventType => ({
  id: 1, slug: "intro-call", title: "Intro call", description: "A short hello", lengthInMinutes: 30, seatsPerSlot: null,
  guestsAllowed: true, fields: [], hidden: false, showAttendeeInfo: false, showAvailabilityCount: true,
  ...over,
});

/** The data each named server function was called with, in call order. */
const callsTo = (fn: string) => server.calls.filter((c) => c.fn === fn).map((c) => c.data);

beforeEach(() => {
  window.sessionStorage.clear();
  quietConsole(/no handler|Failed to fetch|Not found/);
  server.handle("sessionFn", () => USER);
  server.handle("viewerFn", () => ({ signedIn: true, member: true, admin: true }));
  server.handle("bellFn", () => ({ unread: 0, items: [] }));
  server.handle("adminCountsFn", () => ({ inbox: 0, applications: 0, reviews: 0, bookings: 0, zoom: 0 }));
  server.handle("adminBusinessesFn", () => [BUSINESS]);
  server.handle("adminCalBookingsFn", () => ({ bookings: [], hasMore: false }));
  server.handle("adminCalEventTypesFn", () => []);
  server.handle("saveCalEventTypeFn", () => undefined);
});

afterEach(closeApp);

describe("/admin/appointments", () => {
  it("opens as an admin with the bookings and appointment types cards", async () => {
    server.handle("adminCalBookingsFn", () => ({ bookings: [booking()], hasMore: false }));
    server.handle("adminCalEventTypesFn", () => [eventType()]);
    await openApp("/admin/appointments");
    expect(await screen.findByRole("heading", { level: 1, name: "Calendar" })).toBeTruthy();
    expect(await screen.findByRole("table", { name: "Bookings" })).toBeTruthy();
    expect(await screen.findByText("Headshot session")).toBeTruthy();
    expect(await screen.findByText("Intro call")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New type" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit Intro call" })).toBeTruthy();
    // A single business needs no switcher.
    expect(screen.queryByLabelText("Business")).toBeNull();
    expect(callsTo("adminCalBookingsFn")).toContainEqual({ status: "upcoming", skip: 0 });
    expect(callsTo("adminCalEventTypesFn")).toContainEqual({ business: undefined });
  });

  it("creates a new appointment type, sends it to Cal and shows it in the list", async () => {
    const types: EditableEventType[] = [];
    server.handle("adminCalEventTypesFn", () => types);
    server.handle("saveCalEventTypeFn", (data) => {
      const input = (data as { eventType: Omit<EditableEventType, "id" | "fields" | "guestsAllowed" | "hidden"> & { description: string | null } }).eventType;
      types.push({ id: 7, ...input, description: input.description || null, guestsAllowed: true, fields: [], hidden: false });
    });
    await openApp("/admin/appointments");
    expect(await screen.findByText("No appointment types yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New type" }));
    const form = screen.getByRole("form", { name: "New appointment type" });
    fireEvent.change(within(form).getByLabelText(/^Title/), { target: { value: "Portfolio review" } });
    fireEvent.change(within(form).getByLabelText(/^Web address/), { target: { value: "portfolio-review" } });
    fireEvent.change(within(form).getByLabelText(/^Description/), { target: { value: "Bring three pieces." } });
    fireEvent.change(within(form).getByLabelText(/^Length/), { target: { value: "45" } });
    fireEvent.change(within(form).getByLabelText(/^Seats per time/), { target: { value: "4" } });
    expect(within(form).getByRole("switch", { name: /Show seats left/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));

    // The editor closes and the list is read again with the new type.
    expect(await screen.findByText("Portfolio review")).toBeTruthy();
    expect(screen.queryByRole("form", { name: "New appointment type" })).toBeNull();
    expect(screen.getByText("/book/portfolio-review · 45 min · 4 seats")).toBeTruthy();
    expect(callsTo("saveCalEventTypeFn")).toEqual([{
      eventType: {
        title: "Portfolio review", slug: "portfolio-review", description: "Bring three pieces.",
        lengthInMinutes: 45, seatsPerSlot: 4, showAttendeeInfo: false, showAvailabilityCount: true,
      },
    }]);
  });

  it("edits an existing appointment type, sends its id and shows the saved details", async () => {
    const types: EditableEventType[] = [eventType()];
    server.handle("adminCalEventTypesFn", () => types);
    server.handle("saveCalEventTypeFn", (data) => {
      const input = (data as { eventType: { id: number } & Partial<EditableEventType> & { description: string | null } }).eventType;
      const at = types.findIndex((t) => t.id === input.id);
      if (at >= 0) types[at] = { ...types[at]!, ...input, description: input.description || null };
    });
    await openApp("/admin/appointments");
    expect(await screen.findByText("Intro call")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit Intro call" }));
    const form = screen.getByRole("form", { name: "Edit Intro call" });
    expect((within(form).getByLabelText(/^Title/) as HTMLInputElement).value).toBe("Intro call");
    expect((within(form).getByLabelText(/^Web address/) as HTMLInputElement).value).toBe("intro-call");
    expect((within(form).getByLabelText(/^Description/) as HTMLTextAreaElement).value).toBe("A short hello");
    expect((within(form).getByLabelText(/^Length/) as HTMLInputElement).value).toBe("30");
    fireEvent.change(within(form).getByLabelText(/^Title/), { target: { value: "Intro chat" } });
    fireEvent.change(within(form).getByLabelText(/^Length/), { target: { value: "20" } });
    fireEvent.change(within(form).getByLabelText(/^Seats per time/), { target: { value: "2" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Intro chat")).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Edit Intro call" })).toBeNull();
    expect(screen.getByText("/book/intro-call · 20 min · 2 seats")).toBeTruthy();
    expect(callsTo("saveCalEventTypeFn")).toEqual([{
      eventType: {
        id: 1, title: "Intro chat", slug: "intro-call", description: "A short hello",
        lengthInMinutes: 20, seatsPerSlot: 2, showAttendeeInfo: false, showAvailabilityCount: true,
      },
    }]);
  });

  it("closes the type editor with Close without saving, asking before what she typed is dropped", async () => {
    server.handle("adminCalEventTypesFn", () => [eventType(), eventType({ id: 2, slug: "tour", title: "Studio tour" })]);
    await openApp("/admin/appointments");
    expect(await screen.findByText("Intro call")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit Intro call" }));
    const edit = screen.getByRole("form", { name: "Edit Intro call" });
    fireEvent.change(within(edit).getByLabelText(/^Title/), { target: { value: "Never saved" } });
    // Another type, or Close: kept while she says so.
    fireEvent.click(screen.getByRole("button", { name: "Edit Studio tour" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect((within(edit).getByLabelText(/^Title/) as HTMLInputElement).value).toBe("Never saved");
    fireEvent.click(within(edit).getByRole("button", { name: "Close" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Drop them" }));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Edit Intro call" })).toBeNull());
    expect(callsTo("saveCalEventTypeFn")).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "New type" }));
    const fresh = await screen.findByRole("form", { name: "New appointment type" });
    fireEvent.click(within(fresh).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("form", { name: "New appointment type" })).toBeNull());
    expect(callsTo("saveCalEventTypeFn")).toEqual([]);
  });

  it("shows the server's refusal when a save fails and keeps the editor open", async () => {
    server.handle("saveCalEventTypeFn", () => { throw new Error("The calendar isn’t responding right now."); });
    await openApp("/admin/appointments");
    expect(await screen.findByText("No appointment types yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New type" }));
    const form = screen.getByRole("form", { name: "New appointment type" });
    fireEvent.change(within(form).getByLabelText(/^Title/), { target: { value: "Portfolio review" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect((await within(form).findByRole("alert")).textContent).toBe("The calendar isn’t responding right now.");
    expect(screen.getByRole("form", { name: "New appointment type" })).toBeTruthy();
  });

  it("switches the business for both bookings and appointment types", async () => {
    server.handle("adminBusinessesFn", () => [BUSINESS, "Second Business"]);
    server.handle("adminCalBookingsFn", (data) => {
      const business = (data as { business?: string }).business;
      return business === "Second Business"
        ? { bookings: [booking({ uid: "b2", title: "Shop booking" })], hasMore: false }
        : { bookings: [booking()], hasMore: false };
    });
    server.handle("adminCalEventTypesFn", (data) => {
      const business = (data as { business?: string }).business;
      return business === "Second Business" ? [eventType({ id: 2, slug: "shop-call", title: "Shop call" })] : [eventType()];
    });
    await openApp("/admin/appointments");
    expect(await screen.findByText("Headshot session")).toBeTruthy();
    expect(await screen.findByText("Intro call")).toBeTruthy();
    chooseValue(screen.getByLabelText("Business"), "Second Business");
    expect(await screen.findByText("Shop booking")).toBeTruthy();
    expect(await screen.findByText("Shop call")).toBeTruthy();
    expect(screen.queryByText("Headshot session")).toBeNull();
    expect(screen.queryByText("Intro call")).toBeNull();
    expect(callsTo("adminCalBookingsFn")).toContainEqual({ status: "upcoming", skip: 0, business: "Second Business" });
    expect(callsTo("adminCalEventTypesFn")).toContainEqual({ business: "Second Business" });
  });

  it("starts a switched-to business's bookings at the first page", async () => {
    server.handle("adminBusinessesFn", () => [BUSINESS, "Second Business"]);
    server.handle("adminCalBookingsFn", (data) => {
      const { business, skip } = data as { business?: string; skip: number };
      if (business === "Second Business") return { bookings: skip === 0 ? [booking({ uid: "b3", title: "Shop first page" })] : [], hasMore: false };
      return skip === 0
        ? { bookings: [booking({ uid: "b1", title: "Club first page" })], hasMore: true }
        : { bookings: [booking({ uid: "b2", title: "Club second page" })], hasMore: false };
    });
    await openApp("/admin/appointments");
    expect(await screen.findByText("Club first page")).toBeTruthy();
    const pager = screen.getByRole("navigation", { name: "Bookings pages" });
    fireEvent.click(within(pager).getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Club second page")).toBeTruthy();
    chooseValue(screen.getByLabelText("Business"), "Second Business");
    expect(await screen.findByText("Shop first page")).toBeTruthy();
    expect(callsTo("adminCalBookingsFn")).toContainEqual({ status: "upcoming", skip: 0, business: "Second Business" });
  });

  it("asks for bookings of each status when its filter pill is pressed", async () => {
    server.handle("adminCalBookingsFn", (data) => {
      const { status, skip } = data as { status: string; skip: number };
      return { bookings: [booking({ uid: `${status}-${skip}`, title: `Booking ${status} ${skip}` })], hasMore: false };
    });
    await openApp("/admin/appointments");
    expect(await screen.findByText("Booking upcoming 0")).toBeTruthy();
    const pills = screen.getByRole("group", { name: "Which bookings" });
    for (const [label, status] of [["Past", "past"], ["Cancelled", "cancelled"], ["Unconfirmed", "unconfirmed"]] as const) {
      fireEvent.click(within(pills).getByRole("button", { name: label }));
      expect(await screen.findByText(`Booking ${status} 0`)).toBeTruthy();
      expect(within(pills).getByRole("button", { name: label }).getAttribute("aria-pressed")).toBe("true");
    }
    expect(callsTo("adminCalBookingsFn")).toEqual([
      { status: "upcoming", skip: 0 },
      { status: "past", skip: 0 },
      { status: "cancelled", skip: 0 },
      { status: "unconfirmed", skip: 0 },
    ]);
  });

  it("pages through bookings with Next and Previous", async () => {
    server.handle("adminCalBookingsFn", (data) => {
      const { skip } = data as { skip: number };
      return skip === 0
        ? { bookings: [booking({ uid: "b1", title: "First page booking" })], hasMore: true }
        : { bookings: [booking({ uid: "b2", title: "Second page booking" })], hasMore: false };
    });
    await openApp("/admin/appointments");
    expect(await screen.findByText("First page booking")).toBeTruthy();
    const pager = screen.getByRole("navigation", { name: "Bookings pages" });
    expect(within(pager).getByRole("button", { name: "Previous" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(within(pager).getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Second page booking")).toBeTruthy();
    expect(callsTo("adminCalBookingsFn")).toEqual([{ status: "upcoming", skip: 0 }, { status: "upcoming", skip: 25 }]);
    expect(within(pager).getByRole("button", { name: "Next" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(within(pager).getByRole("button", { name: "Previous" }));
    expect(await screen.findByText("First page booking")).toBeTruthy();
    // Page 1 is still fresh in the cache, so going back shows it without another read.
    expect(callsTo("adminCalBookingsFn")).toEqual([{ status: "upcoming", skip: 0 }, { status: "upcoming", skip: 25 }]);
  });
});
