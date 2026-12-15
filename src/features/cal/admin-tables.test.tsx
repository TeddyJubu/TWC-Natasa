// @vitest-environment jsdom
// The admin calendar's lists at both widths (a table from 78rem, stacked rows below it), and the small wordings beside them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { renderWithQueries } from "@/test/dom";
import { AdminBookingsTable, AdminEventsTable, EventEditorForm, EventTypeEditor, GatheringsPanel, RsvpTable } from "./admin-ui";
import type { AdminBooking, AdminCalEvent } from "./types";

const { list, rsvps, bookings, post } = vi.hoisted(() => ({ list: vi.fn(), rsvps: vi.fn(), bookings: vi.fn(), post: vi.fn() }));
vi.mock("./fns", async (original) => ({
  ...(await original<typeof import("./fns")>()), adminCalEventsFn: list, adminCalRsvpsFn: rsvps, adminCalBookingsFn: bookings,
  adminBusinessesFn: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/app/api", async (original) => ({ ...(await original<typeof import("@/app/api")>()), postApi: post }));
// No router here, so the event editor's unsaved-changes guard has nothing to block (its own test: unsaved-guard.test.tsx).
vi.mock("@/app/layout/unsaved-guard", () => ({ useUnsavedGuard: () => undefined }));
vi.mock("@/app/resize-image", async (original) => ({ ...(await original<typeof import("@/app/resize-image")>()), resizeImage: (file: File) => Promise.resolve(file) }));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()), useNavigate: () => vi.fn(),
  Link: (await import("@/test/dom")).routerStubs.Link,
}));

const event: AdminCalEvent = {
  uid: "evt1", slug: "coffee-connection", title: "Coffee Connection", description: null, category: "Coffee", coverImageUrl: null, coverSrc: null,
  startTime: "2099-01-08T14:00:00.000Z", endTime: "2099-01-08T15:30:00.000Z", timeZone: "America/New_York", location: "Café", capacity: 12,
  status: "SCHEDULED", host: { name: "Host", username: "twc" }, goingCount: 3, maybeCount: 2, spotsLeft: 9, waiting: 1, attendees: [], visibility: "public", showAttendees: true, version: 0,
};
const late = { ...event, uid: "evt2", slug: "late-supper", title: "Late Supper", startTime: "2099-01-09T03:00:00.000Z", endTime: "2099-01-09T06:00:00.000Z" };
const rsvp = (n: number, plusOnes: number, note: string | null = null) => ({
  uid: `r${n}`, name: `Guest ${n}`, email: `g${n}@x.test`, status: "GOING" as const, plusOnes, note, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
});
const booking: AdminBooking = {
  uid: "b1", title: "Headshot session", start: "2099-01-08T15:00:00.000Z", end: "2099-01-08T15:30:00.000Z", status: "accepted", location: "Studio",
  eventTypeSlug: "headshot", cancellationReason: null, attendees: [{ name: "Ada", email: "ada@x.test", timeZone: "America/New_York", notes: null }], guests: [],
};

const realMatchMedia = window.matchMedia;
/** A phone: every min-width query fails, so "not all and (min-width: 78rem)" matches. */
const phone = () => {
  window.matchMedia = ((query: string) => ({
    matches: query.startsWith("not all"), media: query, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
};
beforeEach(() => { list.mockResolvedValue({ events: [], total: 0, categories: [] }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); window.matchMedia = realMatchMedia; });

describe("the events list", () => {
  it("is a table on a wide screen: a date is two lines that never break inside, and each action names its event", () => {
    renderWithQueries(<AdminEventsTable events={[event, late]} caption="Upcoming events" />);
    const table = within(screen.getByRole("region", { name: "Upcoming events" })).getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Event", "When", "Status", "RSVPs", "Actions"]);
    expect(screen.queryByRole("list")).toBeNull();
    const [, first, second] = within(table).getAllByRole("row");
    const lines = (row: HTMLElement) => [...within(row).getAllByRole("cell")[0].querySelectorAll("span")].map((s) => [s.textContent, s.className]);
    expect(lines(first)).toEqual([["Thu, Jan 8, 2099", "block whitespace-nowrap"], ["9:00 AM – 10:30 AM EST", "block whitespace-nowrap"]]);
    // Past midnight: the start over the end.
    expect(lines(second)).toEqual([["Thu, Jan 8, 2099 · 10:00 PM –", "block whitespace-nowrap"], ["Fri, Jan 9, 2099 · 1:00 AM EST", "block whitespace-nowrap"]]);
    expect(within(first).getAllByRole("cell")[2].textContent).toBe("3\u202F/\u202F12 going2 maybe · 1 waitingSpot open");
    expect(within(first).getByRole("link", { name: "Open Coffee Connection" }).getAttribute("href")).toBe("/admin/events/evt1");
    expect(within(first).getByRole("button", { name: "Copy link to Coffee Connection" })).toBeTruthy();
    expect(table.className).not.toMatch(/min-w-\[46rem\]/);
  });

  it("is a list of stacked rows below 78rem, with the title, date, status, counts and both actions in every row", () => {
    phone();
    renderWithQueries(<AdminEventsTable events={[event, late]} caption="Upcoming events" />);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("region")).toBeNull();
    const rows = within(screen.getByRole("list", { name: "Upcoming events" })).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    const row = within(rows[0]);
    expect(row.getByRole("link", { name: "Coffee Connection" })).toBeTruthy();
    expect(row.getByText("Thu, Jan 8, 2099")).toBeTruthy();
    expect(row.getByText("9:00 AM – 10:30 AM EST")).toBeTruthy();
    expect(row.getByText("Scheduled")).toBeTruthy();
    // Every chip on one line, then the counts on the next.
    expect(row.getByText("Scheduled").parentElement!.textContent).toBe("ScheduledSpot open");
    expect(rows[0].textContent).toContain("3\u202F/\u202F12 going · 2 maybe · 1 waiting");
    expect(row.getByRole("link", { name: "Open Coffee Connection" })).toBeTruthy();
    expect(row.getByRole("button", { name: "Copy link to Coffee Connection" })).toBeTruthy();
    // Nothing forces a width, and the controls sit at the row's start.
    expect(rows[0].className).toMatch(/flex-col items-start/);
    // A long word breaks inside the row, and Safari keeps the list's role without its markers.
    expect(rows[0].className).toMatch(/wrap-anywhere .*\*:max-w-full/);
    expect(screen.getByRole("list", { name: "Upcoming events" }).getAttribute("role")).toBe("list");
    expect(readFileSync("src/app/layout/narrow.ts", "utf8")).toContain('export const NARROW = "not all and (min-width: 78rem)";');
    expect(rows[0].innerHTML).not.toMatch(/min-w-\[/);
  });

  it("says a calendar outage once", async () => {
    list.mockRejectedValue(new Error("The calendar isn’t responding right now. Please try again in a moment."));
    renderWithQueries(<GatheringsPanel />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("The calendar isn’t responding right now. Please try again in a moment.");
  });
});

describe("the RSVP list", () => {
  it("counts one guest as a guest and two as guests", async () => {
    rsvps.mockResolvedValue([rsvp(1, 1)]);
    renderWithQueries(<RsvpTable event={event} />);
    expect(await screen.findByText("1 going + 1 guest = 2 seats · 0 maybe · 0 can’t go")).toBeTruthy();
    cleanup();
    rsvps.mockResolvedValue([rsvp(1, 1), rsvp(2, 1)]);
    renderWithQueries(<RsvpTable event={event} />);
    expect(await screen.findByText("2 going + 2 guests = 4 seats · 0 maybe · 0 can’t go")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "RSVP list" })).getByRole("table")).toBeTruthy();
  });

  it("is a list below 78rem: name, answer, email, guests and note", async () => {
    phone();
    rsvps.mockResolvedValue([rsvp(1, 1, "Running late"), rsvp(2, 0)]);
    renderWithQueries(<RsvpTable event={event} />);
    const rows = within(await screen.findByRole("list", { name: "RSVP list" })).getAllByRole("listitem");
    expect(screen.queryByRole("table")).toBeNull();
    expect(rows[0].textContent).toBe("Guest 1Goingg1@x.test+ 1 guestRunning late");
    expect(within(rows[0]).getByRole("link", { name: "g1@x.test" }).getAttribute("href")).toBe("mailto:g1%40x.test");
    expect(rows[1].textContent).toBe("Guest 2Goingg2@x.test");
  });
});

describe("the event page's sections on a phone", () => {
  it("an empty list is one line, with no row of controls that have nothing to act on", async () => {
    rsvps.mockResolvedValue([]);
    renderWithQueries(<RsvpTable event={event} />);
    expect((await screen.findByText("No RSVPs here yet.")).closest(".air-empty")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeTruthy();
    cleanup();
    phone();
    renderWithQueries(<RsvpTable event={event} />);
    expect((await screen.findByText("No RSVPs here yet.")).closest(".air-empty")).toBeNull();
    expect(screen.queryByRole("button", { name: "Download CSV" })).toBeNull();
    expect(screen.getByRole("button", { name: "Add an RSVP" })).toBeTruthy();
  });

  it("the editor's fields line up with the rules above them, and Save sticks to the window's foot", () => {
    renderWithQueries(<EventEditorForm />);
    const form = screen.getByRole("form", { name: "New event" });
    expect(form.className).not.toMatch(/(^| )p[xlr]?-4( |$)/); // a Card's rows keep no side padding; a form's own would inset it
    expect(screen.getByRole("button", { name: "Save draft" }).parentElement!.className).toMatch(/max-sm:sticky max-sm:bottom-0/);
  });

  it("a toast's empty box takes no gap between the buttons it sits with", () => {
    renderWithQueries(<EventEditorForm />);
    expect(document.querySelector(".twc-toast")!.parentElement!.className).toBe("absolute");
  });
});

describe("an appointment type's editor", () => {
  it("takes the focus and the view when it opens under the list", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    renderWithQueries(<EventTypeEditor onDone={() => undefined} />);
    expect(document.activeElement).toBe(screen.getByRole("form", { name: "New appointment type" }));
    expect(scroll).toHaveBeenCalledWith({ block: "start" });
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });
});

describe("the bookings list", () => {
  it("is a table on a wide screen and a list below 78rem", async () => {
    bookings.mockResolvedValue({ bookings: [booking], hasMore: false });
    renderWithQueries(<AdminBookingsTable />);
    const table = await screen.findByRole("table", { name: "Bookings" });
    expect(within(table).getAllByRole("cell")[0].textContent).toBe("Thu, Jan 8, 209910:00 AM – 10:30 AM EST");
    cleanup();
    phone();
    renderWithQueries(<AdminBookingsTable />);
    const row = within(await screen.findByRole("list", { name: "Bookings" })).getByRole("listitem");
    expect(screen.queryByRole("table")).toBeNull();
    expect(row.textContent).toBe("Headshot sessionStudioThu, Jan 8, 209910:00 AM – 10:30 AM ESTAda · ada@x.testaccepted");
  });
});

describe("the cover upload", () => {
  it("is an outline pill around the native file input, with the chosen file's name beside it", async () => {
    post.mockResolvedValue({ url: "https://twc.test/media/event-covers/abc.webp" });
    renderWithQueries(<EventEditorForm />);
    const input = screen.getByLabelText("Upload a cover") as HTMLInputElement;
    expect(input.type).toBe("file");
    expect(input.className).toBe("sr-only");
    const pill = input.closest("label")!;
    expect(pill.className).toContain("twc-btn--outline");
    expect(pill.className).toContain("ui-file"); // the library's file pill: it rings while its input has the keyboard
    expect(screen.getByText("JPG, PNG or WebP. It’s stored on this site.").id).toBe(input.getAttribute("aria-describedby"));
    fireEvent.change(input, { target: { files: [new File(["x"], "supper.jpg", { type: "image/jpeg" })] } });
    await waitFor(() => expect(document.getElementById(input.getAttribute("aria-describedby")!)!.textContent).toBe("Uploaded. Save to use it."));
    expect(document.getElementById(input.getAttribute("aria-describedby")!)!.getAttribute("role")).toBe("status");
    expect(pill.nextElementSibling!.textContent).toBe("supper.jpg");
    expect((screen.getByLabelText(/^Cover image address/) as HTMLInputElement).value).toBe("https://twc.test/media/event-covers/abc.webp");
    expect((post.mock.calls[0][1] as FormData).get("kind")).toBe("event-cover");
  });

  it("refuses another kind of file beside the button", async () => {
    renderWithQueries(<EventEditorForm />);
    fireEvent.change(screen.getByLabelText("Upload a cover"), { target: { files: [new File(["x"], "notes.pdf", { type: "application/pdf" })] } });
    expect((await screen.findByRole("alert")).textContent).toBe("Please choose a JPG, PNG or WebP image.");
    expect(post).not.toHaveBeenCalled();
  });
});

describe("room for the Eve button", () => {
  it("the admin column gives up the button's width from lg", () => {
    expect(readFileSync("src/app/twc-app.css", "utf8")).toMatch(/@media \(min-width: 64rem\) \{ \.air-eve-clear \{ padding-right: 5\.5rem; \} \}/);
    expect(readFileSync("src/app/layout/AppShell.tsx", "utf8")).toContain('className="air-eve-clear min-w-0 flex-1"');
  });
});
