// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { BookingFlow, BookingForm, ManageBooking, SlotPicker } from "./booking-ui";
import type { CalSlot, PublicBooking, PublicEventType } from "./types";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
const slotsFn = vi.hoisted(() => vi.fn());
vi.mock("./queries", async (orig) => ({
  ...(await orig<object>()),
  calSlotsQuery: (input: object) => ({ queryKey: ["slots", input], queryFn: slotsFn }),
}));
const zone = vi.hoisted(() => ({ now: undefined as string | undefined }));
vi.mock("./time", async (orig) => {
  const real = await orig<typeof import("./time")>();
  return { ...real, browserTimeZone: () => zone.now ?? real.browserTimeZone() };
});
afterEach(() => { cleanup(); zone.now = undefined; vi.unstubAllGlobals(); });

const slot = (start: string, seatsRemaining: number | null = null): CalSlot => ({ start, seatsBooked: null, seatsRemaining, seatsTotal: null });

describe("SlotPicker", () => {
  it("shows each time in the chosen zone", () => {
    const slots = [slot("2026-12-01T15:00:00.000Z")];
    const { unmount } = render(<SlotPicker slots={slots} timeZone="America/New_York" selected={null} onSelect={() => undefined} locale="en-US" />);
    expect(screen.getByRole("button").textContent).toContain("10:00");
    unmount();
    render(<SlotPicker slots={slots} timeZone="Asia/Tokyo" selected={null} onSelect={() => undefined} locale="en-US" />);
    expect(screen.getByRole("button").textContent).toContain("12:00");
  });
  it("reports the picked slot and marks the selected one", () => {
    const onSelect = vi.fn();
    render(<SlotPicker slots={[slot("2026-12-01T15:00:00.000Z"), slot("2026-12-01T16:00:00.000Z")]} timeZone="UTC" selected="2026-12-01T16:00:00.000Z" onSelect={onSelect} locale="en-US" />);
    const [first, second] = screen.getAllByRole("button");
    expect(second.getAttribute("aria-pressed")).toBe("true");
    expect(first.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(first);
    expect(onSelect).toHaveBeenCalledWith("2026-12-01T15:00:00.000Z");
  });
  it("shows seats left on a group slot", () => {
    render(<SlotPicker slots={[slot("2026-12-01T15:00:00.000Z", 2)]} timeZone="UTC" selected={null} onSelect={() => undefined} locale="en-US" />);
    expect(screen.getByRole("button").textContent).toContain("2 left");
  });
  it("tells the two hours of a clock change apart by their zone's names, and leaves the others plain", () => {
    render(<SlotPicker slots={["2026-11-01T04:00:00.000Z", "2026-11-01T05:00:00.000Z", "2026-11-01T06:00:00.000Z"].map((s) => slot(s))} timeZone="America/New_York" selected={null} onSelect={() => undefined} locale="en-US" />);
    expect(screen.getAllByRole("button").map((b) => b.textContent!.replace(/\s/g, " "))).toEqual(["12:00 AM", "1:00 AM EDT", "1:00 AM EST"]);
  });
  it("asks for a day when there are none", () => {
    render(<SlotPicker slots={[]} timeZone="UTC" selected={null} onSelect={() => undefined} locale="en-US" />);
    expect(screen.getByText("Pick a day to see its times.")).toBeTruthy();
  });
});

describe("booking forms", () => {
  it("loads this month's times once, instead of asking again on every render", async () => {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }).format(new Date());
    slotsFn.mockReset();
    slotsFn.mockResolvedValue({ [today]: [slot(`${today}T23:00:00.000Z`)] });
    const type: PublicEventType = {
      id: 1, slug: "t", title: "T", description: null, lengthInMinutes: 30, seatsPerSlot: null, guestsAllowed: false, fields: [],
    };
    renderWithQueries(<BookingFlow type={type} />);
    await waitFor(() => expect(document.querySelector(".grid-cols-7 button:not([disabled])")).toBeTruthy());
    // At most twice: the first render's default zone, then the visitor's own.
    const settled = slotsFn.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(slotsFn.mock.calls.length).toBe(settled);
    expect(settled).toBeLessThanOrEqual(2);
  });

  it("keeps a typed comma, so a second email can follow it", () => {
    const type: PublicEventType = {
      id: 1, slug: "t", title: "T", description: null, lengthInMinutes: 30, seatsPerSlot: null, guestsAllowed: false,
      fields: [{ slug: "cc", type: "multiemail", label: "Also notify", required: false, placeholder: null, options: [] }],
    };
    renderWithQueries(<BookingForm type={type} start="2026-12-01T15:00:00.000Z" timeZone="UTC" onBooked={() => undefined} onSlotTaken={() => undefined} />);
    const box = screen.getByLabelText("Also notify") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "one@example.com," } });
    expect(box.value).toBe("one@example.com,");
  });

  it("says the booking moved on the new booking's page", () => {
    const booking: PublicBooking = {
      uid: "new", seatUid: null, title: "T", eventTypeId: 1, eventTypeSlug: "t", start: "2036-12-01T15:00:00.000Z", end: "2036-12-01T15:30:00.000Z",
      duration: 30, status: "accepted", location: null, hostName: null, attendeeName: "A", timeZone: "UTC", guestsAllowed: true,
    };
    renderWithQueries(<ManageBooking booking={booking} moved onChanged={() => undefined} />);
    expect(screen.getByRole("status").textContent).toBe("Your booking has moved.");
  });

  it("says an old link's booking was moved, with the new one's link, never that it was cancelled", () => {
    const booking: PublicBooking = {
      uid: "old", seatUid: null, title: "T", eventTypeId: 1, eventTypeSlug: "t", start: "2036-12-01T15:00:00.000Z", end: "2036-12-01T15:30:00.000Z",
      duration: 30, status: "cancelled", location: null, hostName: null, attendeeName: "A", timeZone: "UTC", guestsAllowed: true, movedTo: "new",
    };
    renderWithQueries(<ManageBooking booking={booking} onChanged={() => undefined} />);
    expect(screen.getByText(/^This booking was moved to another time\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the new booking" })).toBeTruthy();
    expect(screen.queryByText(/cancelled/i)).toBeNull();
  });

  it("says a cancel failed in the dialog, not on the page it covers", async () => {
    const booking: PublicBooking = {
      uid: "b1", seatUid: null, title: "T", eventTypeId: 1, eventTypeSlug: "t", start: "2036-12-01T15:00:00.000Z", end: "2036-12-01T15:30:00.000Z",
      duration: 30, status: "accepted", location: null, hostName: null, attendeeName: "A", timeZone: "UTC", guestsAllowed: true,
    };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "The calendar is down for a moment." }, { status: 503 })));
    renderWithQueries(<ManageBooking booking={booking} onChanged={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel booking" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Cancel booking" }));
    expect((await dialog.findByRole("alert")).textContent).toBe("The calendar is down for a moment.");
    fireEvent.click(dialog.getByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(screen.queryByText("The calendar is down for a moment.")).toBeNull());
  });
});

describe("the booking flow (audit A-38)", () => {
  const type: PublicEventType = {
    id: 1, slug: "t", title: "T", description: null, lengthInMinutes: 30, seatsPerSlot: null, guestsAllowed: false, fields: [],
  };
  const todayIn = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
  const later = (timeZone: string, hours: number) => {
    const day = todayIn(timeZone);
    return [slot(`${day}T23:${String(hours).padStart(2, "0")}:00.000Z`), slot(`${day}T23:${String(hours + 30).padStart(2, "0")}:00.000Z`)];
  };
  const open = async (timeZone: string) => {
    zone.now = timeZone;
    slotsFn.mockReset();
    slotsFn.mockResolvedValue({ [todayIn(timeZone)]: later(timeZone, 0) });
    renderWithQueries(<BookingFlow type={type} />);
    await waitFor(() => expect(document.querySelector(".grid-cols-7 button:not([disabled])")).toBeTruthy());
    fireEvent.click(document.querySelector<HTMLButtonElement>(".grid-cols-7 button:not([disabled])")!);
  };
  const times = () => Array.from(document.querySelectorAll<HTMLButtonElement>("li > button[aria-pressed]"));
  const posts: Response[] = [];
  const stubBooking = () => {
    const fetcher = vi.fn(async () => posts.shift()!);
    vi.stubGlobal("fetch", fetcher);
    return fetcher;
  };

  it("reads the open times once, in the visitor's own zone, never first in a stand-in one", async () => {
    await open("Asia/Tokyo");
    expect(slotsFn.mock.calls.map((c) => (c[0].queryKey[1] as { timeZone: string }).timeZone)).toEqual(["Asia/Tokyo"]);
  });

  it("keeps everything typed when the time is taken and another is picked", async () => {
    await open("UTC");
    fireEvent.click(times()[0]);
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: "Rosa" } });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: "rosa@x.test" } });
    fireEvent.change(screen.getByLabelText(/Notes/), { target: { value: "Gluten free" } });
    posts.push(Response.json({ error: "That time was just taken.", code: "SLOT_TAKEN" }, { status: 409 }));
    stubBooking();
    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
    await screen.findByText("That time was just taken. Please pick another.");
    expect(screen.queryByLabelText(/Your name/)).toBeNull();
    fireEvent.click(times()[1]);
    expect((screen.getByLabelText(/Your name/) as HTMLInputElement).value).toBe("Rosa");
    expect((screen.getByLabelText(/Email/) as HTMLInputElement).value).toBe("rosa@x.test");
    expect((screen.getByLabelText(/Notes/) as HTMLTextAreaElement).value).toBe("Gluten free");
  });

  it("books once: a second press, while it sends or once it has booked, sends nothing", async () => {
    const fetcher = stubBooking();
    posts.push(Response.json({ uid: "b1", seatUid: null }));
    const onBooked = vi.fn();
    renderWithQueries(<BookingForm type={type} start="2026-12-01T15:00:00.000Z" timeZone="UTC" onBooked={onBooked} onSlotTaken={() => undefined} />);
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: "Rosa" } });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: "rosa@x.test" } });
    const form = screen.getByRole("form", { name: "Your details" });
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(onBooked).toHaveBeenCalledTimes(1));
    // The page is still on its way to the booking: the form stays shut.
    fireEvent.submit(form);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((screen.getByRole("button", { name: "Booked" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("puts focus on the first field it marked", () => {
    renderWithQueries(<BookingForm type={type} start="2026-12-01T15:00:00.000Z" timeZone="UTC" onBooked={() => undefined} onSlotTaken={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
    expect(document.activeElement).toBe(screen.getByLabelText(/Your name/));
  });

  it("a booking on its way stays the only one, even after another day and time are picked meanwhile", async () => {
    await open("UTC");
    fireEvent.click(times()[0]);
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: "Rosa" } });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: "rosa@x.test" } });
    const fetcher = vi.fn(() => new Promise<Response>(() => undefined));
    vi.stubGlobal("fetch", fetcher);
    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
    fireEvent.click(document.querySelector<HTMLButtonElement>(".grid-cols-7 button:not([disabled])")!);
    expect(screen.queryByLabelText(/Your name/)).toBeNull();
    fireEvent.click(times()[1]);
    // Busy, it keeps its focus and says it is working, and a press does nothing.
    const button = screen.getByRole("button", { name: "Booking…" });
    expect(button.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(button);
    fireEvent.submit(screen.getByRole("form", { name: "Your details" }));
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("a send that fails after another time was picked says so on the form now open", async () => {
    await open("UTC");
    fireEvent.click(times()[0]);
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: "Rosa" } });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: "rosa@x.test" } });
    let fail: (r: Response) => void = () => undefined;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { fail = resolve; })));
    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
    fireEvent.click(document.querySelector<HTMLButtonElement>(".grid-cols-7 button:not([disabled])")!);
    fireEvent.click(times()[1]);
    fail(Response.json({ error: "Booking is down for a moment." }, { status: 503 }));
    await screen.findByText("Booking is down for a moment.");
    expect((screen.getByRole("button", { name: "Confirm booking" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("stays booked when what follows the booking throws", async () => {
    const fetcher = stubBooking();
    posts.push(Response.json({ uid: "b1", seatUid: null }));
    const onBooked = vi.fn(() => { throw new Error("navigation failed"); });
    renderWithQueries(<BookingForm type={type} start="2026-12-01T15:00:00.000Z" timeZone="UTC" onBooked={onBooked} onSlotTaken={() => undefined} />);
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: "Rosa" } });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: "rosa@x.test" } });
    const form = screen.getByRole("form", { name: "Your details" });
    // The throw leaves the submit handler; catch it here so it is checked rather than reported as the run's own.
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      fireEvent.submit(form);
      await waitFor(() => expect(onBooked).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(unhandled).toHaveBeenCalledWith(expect.objectContaining({ message: "navigation failed" }), expect.anything()));
    } finally {
      process.off("unhandledRejection", unhandled);
    }
    fireEvent.submit(form);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((screen.getByRole("button", { name: "Booked" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps an extra-emails box as typed, comma and all, across a taken time", async () => {
    const withCc: PublicEventType = { ...type, fields: [{ slug: "cc", type: "multiemail", label: "Also notify", required: false, placeholder: null, options: [] }] };
    zone.now = "UTC";
    slotsFn.mockReset();
    slotsFn.mockResolvedValue({ [todayIn("UTC")]: later("UTC", 0) });
    renderWithQueries(<BookingFlow type={withCc} />);
    await waitFor(() => expect(document.querySelector(".grid-cols-7 button:not([disabled])")).toBeTruthy());
    fireEvent.click(document.querySelector<HTMLButtonElement>(".grid-cols-7 button:not([disabled])")!);
    fireEvent.click(times()[0]);
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: "Rosa" } });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: "rosa@x.test" } });
    fireEvent.change(screen.getByLabelText("Also notify"), { target: { value: "one@example.com," } });
    posts.push(Response.json({ error: "That time was just taken.", code: "SLOT_TAKEN" }, { status: 409 }));
    stubBooking();
    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
    await screen.findByText("That time was just taken. Please pick another.");
    fireEvent.click(times()[1]);
    expect((screen.getByLabelText("Also notify") as HTMLInputElement).value).toBe("one@example.com,");
  });

  it("puts focus on an unanswered required choice too", () => {
    const withChoice: PublicEventType = { ...type, fields: [{ slug: "size", type: "radio", label: "Table size", required: true, placeholder: null, options: ["Two", "Four"] }] };
    renderWithQueries(<BookingForm type={withChoice} start="2026-12-01T15:00:00.000Z" timeZone="UTC" onBooked={() => undefined} onSlotTaken={() => undefined} />);
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: "Rosa" } });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: "rosa@x.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Two" }));
  });
});
