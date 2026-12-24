// @vitest-environment jsdom
// The /book/<type> flow and /booking/<uid> management: the time-zone select, the custom field kinds, guests
// Add/Remove, the slot list's Try again, and the reschedule and add-guests submits.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { chooseValue, renderWithQueries } from "@/test/dom";
import { BookingConfirmation, BookingFlow, BookingForm, ManageBooking } from "./booking-ui";
import type { CalSlot, PublicBooking, PublicEventType } from "./types";

const navigate = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useNavigate: () => navigate,
}));
const slotsFn = vi.hoisted(() => vi.fn());
vi.mock("./queries", async (orig) => {
  const real = await orig<typeof import("./queries")>();
  return { ...real, calSlotsQuery: (input: object) => ({ ...real.calSlotsQuery(input as never), queryFn: () => slotsFn(input) }) };
});
const zone = vi.hoisted(() => ({ now: undefined as string | undefined }));
vi.mock("./time", async (orig) => {
  const real = await orig<typeof import("./time")>();
  return { ...real, browserTimeZone: () => zone.now ?? real.browserTimeZone() };
});

beforeEach(() => { navigate.mockClear(); });
afterEach(() => {
  cleanup();
  zone.now = undefined;
  slotsFn.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const slot = (start: string, seatsRemaining: number | null = null): CalSlot => ({ start, seatsBooked: null, seatsRemaining, seatsTotal: null });
const todayIn = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
const type = (over: Partial<PublicEventType> = {}): PublicEventType => ({
  id: 1, slug: "t", title: "T", description: null, lengthInMinutes: 30, seatsPerSlot: null, guestsAllowed: false, fields: [], ...over,
});
const dayButtons = () => Array.from(document.querySelectorAll<HTMLButtonElement>(".grid-cols-7 button:not([disabled])"));
const times = () => Array.from(document.querySelectorAll<HTMLButtonElement>("li > button[aria-pressed]"));
const openDay = async () => {
  await waitFor(() => expect(dayButtons().length).toBeGreaterThan(0));
  fireEvent.click(dayButtons()[0]!);
};
const fillDetails = () => {
  fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: "Rosa" } });
  fireEvent.change(screen.getByLabelText(/Email/), { target: { value: "rosa@x.test" } });
};
type Post = { url: string; body: Record<string, unknown> };
const stubPosts = (reply: () => Response = () => Response.json({ uid: "b1", seatUid: null })) => {
  const posts: Post[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    posts.push({ url, body: JSON.parse(String(init.body)) });
    return reply();
  }));
  return posts;
};

describe("BookingFlow on /book/<type>", () => {
  it("changes the time zone, reads the open times in it again, and shows them on that clock", async () => {
    zone.now = "UTC";
    slotsFn.mockImplementation(async ({ timeZone }: { timeZone: string }) => {
      const day = todayIn(timeZone);
      return { [day]: [slot(`${day}T03:00:00.000Z`)] };
    });
    renderWithQueries(<BookingFlow type={type()} />);
    await openDay();
    expect(await screen.findByText("3:00 AM")).toBeTruthy();
    const picker = screen.getByRole("combobox", { name: "Time zone" });
    chooseValue(picker, "Asia/Tokyo");
    expect(picker.textContent).toContain("Asia/Tokyo");
    await openDay();
    expect(await screen.findByText("12:00 PM")).toBeTruthy();
    expect(slotsFn.mock.calls.some((c) => (c[0] as { timeZone: string }).timeZone === "Asia/Tokyo")).toBe(true);
  });

  it("renders and sends the select, multiselect, checkbox and boolean booking fields", async () => {
    const withFields = type({
      fields: [
        { slug: "session", type: "select", label: "Session type", required: true, placeholder: null, options: ["Portrait", "Headshot"] },
        { slug: "topics", type: "multiselect", label: "Topics", required: false, placeholder: null, options: ["Lighting", "Poses"] },
        { slug: "addons", type: "checkbox", label: "Add-ons", required: false, placeholder: null, options: ["Retouching"] },
        { slug: "read", type: "boolean", label: "I have read the guide", required: true, placeholder: null, options: [] },
      ],
    });
    const posts = stubPosts();
    const onBooked = vi.fn();
    renderWithQueries(<BookingForm type={withFields} start="2026-12-01T15:00:00.000Z" timeZone="UTC" onBooked={onBooked} onSlotTaken={() => undefined} />);
    fillDetails();
    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
    expect(await screen.findByText("Please fix the highlighted fields.")).toBeTruthy();
    expect(posts).toEqual([]);
    expect(screen.getByRole("combobox", { name: "Session type" }).getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByLabelText(/I have read the guide/).getAttribute("aria-invalid")).toBe("true");

    chooseValue(screen.getByRole("combobox", { name: "Session type" }), "Portrait");
    const topics = screen.getByRole("combobox", { name: "Topics" });
    fireEvent.click(topics);
    const list = document.getElementById(topics.getAttribute("aria-controls")!)!;
    for (const value of ["Lighting", "Poses"]) {
      const option = [...list.querySelectorAll<HTMLElement>("[role=option]")].find((o) => o.dataset.value === value);
      expect(option).toBeTruthy();
      fireEvent.click(option!);
    }
    fireEvent.click(topics);
    fireEvent.click(screen.getByLabelText("Retouching"));
    fireEvent.click(screen.getByLabelText(/I have read the guide/));

    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
    await waitFor(() => expect(onBooked).toHaveBeenCalledTimes(1));
    expect(posts[0]!.url).toBe("/api/book");
    expect(posts[0]!.body).toMatchObject({
      name: "Rosa", email: "rosa@x.test", timeZone: "UTC",
      responses: { session: "Portrait", topics: ["Lighting", "Poses"], addons: ["Retouching"], read: true },
    });
  });

  it("adds and removes guests, checks their emails, and sends only the ones left", async () => {
    const posts = stubPosts();
    const onBooked = vi.fn();
    renderWithQueries(<BookingForm type={type({ guestsAllowed: true })} start="2026-12-01T15:00:00.000Z" timeZone="UTC" onBooked={onBooked} onSlotTaken={() => undefined} />);
    fillDetails();
    expect(screen.queryByLabelText("Guest 1 email")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add a guest" }));
    fireEvent.change(screen.getByLabelText("Guest 1 email"), { target: { value: "friend@x.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Add a guest" }));
    fireEvent.change(screen.getByLabelText("Guest 2 email"), { target: { value: "not-an-email" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
    expect(await screen.findByText("One of those guest emails doesn’t look right.")).toBeTruthy();
    expect(posts).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Remove guest 2" }));
    expect(screen.queryByLabelText("Guest 2 email")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
    await waitFor(() => expect(onBooked).toHaveBeenCalledTimes(1));
    expect(posts[0]!.body).toMatchObject({ guests: ["friend@x.test"] });
  });

  it("says when the open times couldn’t be read and Try again reads them again", async () => {
    zone.now = "UTC";
    const day = todayIn("UTC");
    slotsFn.mockRejectedValueOnce(new Error("The calendar isn’t responding."));
    slotsFn.mockResolvedValue({ [day]: [slot(`${day}T15:00:00.000Z`)] });
    renderWithQueries(<BookingFlow type={type()} />);
    expect(await screen.findByText("We couldn’t load the open times.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await openDay();
    expect(await screen.findByText("3:00 PM")).toBeTruthy();
    expect(slotsFn).toHaveBeenCalledTimes(2);
  });
});

describe("ManageBooking on /booking/<uid>", () => {
  const booking = (over: Partial<PublicBooking> = {}): PublicBooking => ({
    uid: "b1", seatUid: null, title: "Headshot session", eventTypeId: 1, eventTypeSlug: "t",
    start: new Date(Date.now() + 3 * 86_400_000).toISOString(), end: new Date(Date.now() + 3 * 86_400_000 + 30 * 60_000).toISOString(),
    duration: 30, status: "accepted", location: null, hostName: null, attendeeName: "Rosa", timeZone: "UTC", guestsAllowed: false, ...over,
  });

  it.each([["accepted", /You.re booked/], ["pending", /Your request is in/], ["rejected", null], ["cancelled", null]] as const)("right after booking, a %s one says what it is", (status, words) => {
    renderWithQueries(<BookingConfirmation booking={booking({ status })} />);
    if (words) expect(screen.getByRole("status").textContent).toMatch(words);
    else expect(screen.queryByRole("status")).toBeNull();
    if (status !== "accepted") expect(screen.queryByText(/You.re booked/)).toBeNull();
  });
  it("an old link to a booking that is over says nothing of being booked", () => {
    renderWithQueries(<BookingConfirmation booking={booking({ status: "accepted", start: "2020-01-01T10:00:00.000Z", end: "2020-01-01T10:30:00.000Z" })} />);
    expect(screen.queryByRole("status")).toBeNull();
  });


  it("moves the booking to the picked time and says it moved", async () => {
    const day = todayIn("UTC");
    slotsFn.mockResolvedValue({ [day]: [slot(`${day}T15:00:00.000Z`)] });
    const posts = stubPosts(() => Response.json({ uid: "b2", seatUid: null }));
    renderWithQueries(<ManageBooking booking={booking()} onChanged={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Reschedule" }));
    expect(screen.getByRole("button", { name: "Reschedule" }).getAttribute("aria-expanded")).toBe("true");
    await openDay();
    fireEvent.click(times()[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Move my booking" }));
    expect(await screen.findByText("Your booking has moved.")).toBeTruthy();
    expect(posts).toEqual([{ url: "/api/booking/b1", body: { action: "reschedule", start: `${day}T15:00:00.000Z`, attempt: expect.stringMatching(/^[0-9a-f]{32}$/) } }]);
    expect(navigate).toHaveBeenCalledWith(expect.objectContaining({
      to: "/booking/$uid", params: { uid: "b2" }, search: { moved: 1 }, replace: true,
    }));
  });

  it("drops a picked time when the panel closes, and one that was just taken, reading the open times again", async () => {
    const day = todayIn("UTC");
    slotsFn.mockResolvedValue({ [day]: [slot(`${day}T15:00:00.000Z`)] });
    stubPosts(() => Response.json({ error: "That time was just taken.", code: "SLOT_TAKEN" }, { status: 409 }));
    const move = () => screen.getByRole("button", { name: "Move my booking" }) as HTMLButtonElement;
    renderWithQueries(<ManageBooking booking={booking()} onChanged={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Reschedule" }));
    await openDay();
    fireEvent.click(times()[0]!);
    expect(move().disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Reschedule" }));
    fireEvent.click(screen.getByRole("button", { name: "Reschedule" }));
    expect(move().disabled).toBe(true);
    await openDay();
    fireEvent.click(times()[0]!);
    const reads = slotsFn.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Move my booking" }));
    expect(await screen.findByText("That time was just taken.")).toBeTruthy();
    await waitFor(() => expect(slotsFn.mock.calls.length).toBeGreaterThan(reads));
    expect(move().disabled).toBe(true);
  });

  it("after a cancel, puts focus on the line that says so, not on whatever is left of the page", async () => {
    stubPosts();
    function Held() {
      const [b, setB] = React.useState(booking());
      return <ManageBooking booking={b} onChanged={() => setB({ ...b, status: "cancelled" })} />;
    }
    renderWithQueries(<Held />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel booking" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /^(Yes, )?cancel/i }));
    const said = await screen.findByText("Your booking is cancelled.");
    await waitFor(() => expect(document.activeElement?.textContent).toBe(said.textContent));
  });

  it("adds guests by email, refusing an invalid address, and says they were added", async () => {
    const posts = stubPosts(() => Response.json({ uid: "b1", seatUid: null }));
    const onChanged = vi.fn();
    renderWithQueries(<ManageBooking booking={booking({ guestsAllowed: true })} onChanged={onChanged} />);
    fireEvent.click(screen.getByRole("button", { name: "Add guests" }));
    const panel = within(screen.getByRole("region", { name: "Add guests" }));
    fireEvent.change(panel.getByLabelText("Guest 1 email"), { target: { value: "nope" } });
    fireEvent.click(panel.getByRole("button", { name: "Add guests" }));
    expect(await screen.findByText("Please enter valid guest emails.")).toBeTruthy();
    expect(posts).toEqual([]);

    fireEvent.change(panel.getByLabelText("Guest 1 email"), { target: { value: "friend@x.test" } });
    fireEvent.click(panel.getByRole("button", { name: "Add guests" }));
    expect(await screen.findByText("Your guests have been added.")).toBeTruthy();
    expect(posts).toEqual([{ url: "/api/booking/b1", body: { action: "guests", guests: ["friend@x.test"] } }]);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("region", { name: "Add guests" })).toBeNull();
  });
});
