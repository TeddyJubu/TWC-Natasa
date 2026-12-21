// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { chooseValue, renderWithQueries } from "@/test/dom";
import { matchCategory, nextWeekly } from "./admin-state";
import { AdminEventsTable, CancelEventDialog, EventEditorForm, EventTypeEditor, PublishBar, RsvpTable, WaitlistCard } from "./admin-ui";
import { eventCopy } from "./event-copy";
import { checkEvent, EVENT_CHANGED, type AdminCalEvent, type EventVisibility } from "./types";

const { save, list, rsvps, waitlist } = vi.hoisted(() => ({ save: vi.fn(), list: vi.fn(), rsvps: vi.fn(), waitlist: vi.fn() }));
vi.mock("./fns", async (original) => ({
  ...(await original<typeof import("./fns")>()), saveCalEventFn: save, adminCalEventsFn: list, adminCalRsvpsFn: rsvps, adminCalWaitlistFn: waitlist,
}));
// The unsaved-changes guard (audit A-48; its own test is src/app/layout/unsaved-guard.test.tsx): what this editor tells it.
const guard = vi.hoisted(() => vi.fn<(dirty: boolean, what: string) => void>());
vi.mock("@/app/layout/unsaved-guard", () => ({ useUnsavedGuard: guard }));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()), useNavigate: () => vi.fn(),
  Link: (await import("@/test/dom")).routerStubs.Link,
}));

const event: AdminCalEvent = {
  uid: "evt1", slug: "coffee-connection", title: "Coffee Connection", description: "Bring a friend", category: "Coffee", coverImageUrl: null, coverSrc: null,
  startTime: "2020-01-08T14:00:00.000Z", endTime: "2020-01-08T15:30:00.000Z", timeZone: "America/New_York", location: "Café", capacity: 12,
  status: "SCHEDULED", host: { name: "Host", username: "twc" }, goingCount: 3, maybeCount: 0, spotsLeft: 9, attendees: [], visibility: "public", showAttendees: true, version: 3,
};
const sent = (call = 0) => save.mock.calls[call][0].data as { uid?: string; version?: number; event: Record<string, unknown> };
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("category spelling", () => {
  it("takes the spelling already in use, whatever the case and spacing", () => {
    expect(matchCategory("  happy   hour ", ["Coffee", "Happy Hour"])).toBe("Happy Hour");
    expect(matchCategory("Book club", ["Coffee"])).toBe("Book club");
    expect(matchCategory("", ["Coffee"])).toBe("");
  });
});

describe("a duplicate's times", () => {
  it("is a week on when that is still ahead", () => {
    expect(nextWeekly("2030-01-08T09:00", "2030-01-08T10:30", "2030-01-01T00:00")).toEqual({ start: "2030-01-15T09:00", end: "2030-01-15T10:30" });
  });
  it("is blank when the original's time isn't one, so the editor opens for the admin to fill in (audit A-43)", () => {
    expect(nextWeekly("", "2030-01-08T10:30", "2030-01-01T00:00")).toEqual({ start: "", end: "" });
    expect(nextWeekly("2030-01-08T09:00", "", "2030-01-01T00:00")).toEqual({ start: "", end: "" });
  });
  it("moves on by whole weeks past today, keeping the weekday and time", () => {
    const { start, end } = nextWeekly("2030-01-08T09:00", "2030-01-08T10:30", "2030-02-20T12:00");
    expect(start).toBe("2030-02-26T09:00");
    expect(end).toBe("2030-02-26T10:30");
  });
});

describe("the event editor", () => {
  it("creates a new event as a draft until it is published", async () => {
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    save.mockResolvedValue(event);
    renderWithQueries(<EventEditorForm />);
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Supper" } });
    fireEvent.change(screen.getByLabelText(/^Starts/), { target: { value: "2030-03-01T19:00" } });
    fireEvent.change(screen.getByLabelText(/^Ends/), { target: { value: "2030-03-01T21:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event.visibility).toBe("draft");
  });

  it("creates an event straight for members when that is chosen", async () => {
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    save.mockResolvedValue(event);
    renderWithQueries(<EventEditorForm />);
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Supper" } });
    fireEvent.change(screen.getByLabelText(/^Starts/), { target: { value: "2030-03-01T19:00" } });
    fireEvent.change(screen.getByLabelText(/^Ends/), { target: { value: "2030-03-01T21:00" } });
    chooseValue(screen.getByLabelText(/^Who can see it/), "members");
    fireEvent.click(screen.getByRole("button", { name: "Create and publish" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event.visibility).toBe("members");
  });

  it("files a typed category under the one in use", async () => {
    list.mockResolvedValue({ events: [], total: 0, categories: ["Happy Hour"] });
    save.mockResolvedValue(event);
    renderWithQueries(<EventEditorForm event={event} />);
    await waitFor(() => expect(document.querySelector("datalist option[value='Happy Hour']")).toBeTruthy());
    fireEvent.change(screen.getByLabelText(/^Category/), { target: { value: "happy hour" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event.category).toBe("Happy Hour");
  });

  it("duplicates as a new draft a week on, with a dated web address and none of the original's id", async () => {
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    save.mockResolvedValue({ ...event, uid: "evt2" });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2020-01-02T12:00:00Z") });
    renderWithQueries(<EventEditorForm template={event} />);
    vi.useRealTimers();
    expect((screen.getByLabelText(/^Starts/) as HTMLInputElement).value).toBe("2020-01-15T09:00");
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    const body = sent();
    expect(body.uid).toBeUndefined();
    expect(body.event).toMatchObject({ title: "Coffee Connection", slug: "coffee-connection-2020-01-15", visibility: "draft", capacity: 12, location: "Café", category: "Coffee" });
  });

  // Eve's duplicate_event builds the copy on the server (eventCopy): the same event as Duplicate saved untouched.
  it.each<[string, Partial<AdminCalEvent>]>([
    ["an event from before its place was kept", {}],
    ["an old one held on a call", { location: "https://zoom.us/j/1" }],
    ["an online one sold online", { placeKept: true, mode: "online", location: "Online", joinDetails: "https://zoom.us/j/2", access: { kind: "ticketed", memberPrice: "$20", guestPrice: "$35", memberCents: 2000, guestCents: 3500, online: true } }],
    ["a hybrid one paid at the door, with its RSVPs on Luma", { placeKept: true, mode: "hybrid", joinDetails: "Dial in", showAttendees: false, capacity: null, access: { kind: "ticketed", memberPrice: "$20", guestPrice: null, memberCents: 2000, atDoor: true }, rsvp: { place: "luma", url: "https://luma.com/x", lumaId: null } }],
  ])("the server's copy is what Duplicate saves: %s", async (_what, over) => {
    const now = new Date("2020-01-20T12:00:00Z");
    const source = { ...event, ...over };
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    save.mockResolvedValue({ ...event, uid: "evt2" });
    vi.useFakeTimers({ toFake: ["Date"], now });
    renderWithQueries(<EventEditorForm template={source} />);
    vi.useRealTimers();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(checkEvent(eventCopy(source, { now: now.getTime() }), true)).toEqual({ ok: true, value: sent().event });
  });

  it("a copy on a given day keeps the time of day across a clock change, and an end after midnight", () => {
    const late = { ...event, startTime: "2026-02-28T02:00:00.000Z", endTime: "2026-02-28T06:00:00.000Z" }; // 9 PM to 1 AM, EST
    expect(eventCopy(late, { date: "2026-03-20" })).toMatchObject({ startTime: "2026-03-21T01:00:00.000Z", endTime: "2026-03-21T05:00:00.000Z", slug: "Coffee Connection 2026-03-20" });
  });
});

describe("publishing", () => {
  it("puts a draft on the calendar and changes nothing else", async () => {
    save.mockResolvedValue(event);
    renderWithQueries(<PublishBar event={{ ...event, visibility: "draft" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    // Only who can see it, with the version it was read at: the server lays it over the event as it is now.
    expect(sent()).toEqual({ uid: "evt1", version: 3, event: { visibility: "public" } });
  });

  it("can go to members only, in one press", async () => {
    save.mockResolvedValue(event);
    renderWithQueries(<PublishBar event={{ ...event, visibility: "draft" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish to members only" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent()).toEqual({ uid: "evt1", version: 3, event: { visibility: "members" } });
  });
  it("an edit keeps a members-only event members-only", async () => {
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    save.mockResolvedValue(event);
    renderWithQueries(<EventEditorForm event={{ ...event, visibility: "members" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event.visibility).toBe("members");
  });
  it("follows a press of Publish, so saving the form below can't reopen a members-only event", async () => {
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    save.mockResolvedValue(event);
    function Reloaded() {
      const [visibility, setVisibility] = React.useState<EventVisibility>("draft");
      return <><button type="button" onClick={() => setVisibility("members")}>reload</button><EventEditorForm event={{ ...event, visibility }} /></>;
    }
    renderWithQueries(<Reloaded />);
    fireEvent.click(screen.getByRole("button", { name: "reload" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event.visibility).toBe("members");
  });

  it("reads the event again after a failed save: it may already be closed here", async () => {
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    save.mockRejectedValue(new Error("The calendar isn’t responding."));
    const { queryClient } = renderWithQueries(<><EventEditorForm event={event} /><PublishBar event={{ ...event, visibility: "draft" }} /></>);
    const again = vi.spyOn(queryClient, "invalidateQueries");
    for (const name of ["Save changes", "Publish to members only"]) {
      again.mockClear();
      fireEvent.click(screen.getByRole("button", { name }));
      await screen.findAllByRole("alert");
      await waitFor(() => expect(again, name).toHaveBeenCalledWith({ queryKey: ["cal"] }));
    }
  });

  it("shows nothing for a published, link-only or cancelled event", () => {
    const { container } = renderWithQueries(<><PublishBar event={event} /><PublishBar event={{ ...event, visibility: "link" }} /><PublishBar event={{ ...event, visibility: "draft", status: "CANCELLED" }} /></>);
    expect(container.textContent).toBe("");
  });
});

describe("an event that changed since it was opened", () => {
  beforeEach(() => { list.mockResolvedValue({ events: [], total: 0, categories: [] }); });
  /** The editor on an event the page reads again: "reload" hands it `next`, as a refetch would. */
  function Reloaded({ next }: { next: AdminCalEvent }) {
    const [current, setCurrent] = React.useState(event);
    return <><button type="button" onClick={() => setCurrent(next)}>reload</button><EventEditorForm event={current} /></>;
  }
  const notice = () => screen.queryByText("This event changed since you opened it.");
  const value = (label: RegExp) => (screen.getByLabelText(label) as HTMLInputElement).value;

  it("sends a change with the version of the copy its fields came from, and a new event with none", async () => {
    save.mockResolvedValue(event);
    renderWithQueries(<EventEditorForm event={event} />);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent()).toMatchObject({ uid: "evt1", version: 3 });
    cleanup();
    save.mockClear();
    renderWithQueries(<EventEditorForm template={event} />);
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent()).not.toHaveProperty("version");
    expect(sent()).not.toHaveProperty("uid");
  });

  it("two tabs: says so, saves nothing over the other change, and keeps what was typed until the latest is loaded", async () => {
    save.mockResolvedValue({ ...event, version: 5 });
    renderWithQueries(<Reloaded next={{ ...event, title: "Renamed in another tab", location: "The garden", version: 4 }} />);
    fireEvent.change(screen.getByLabelText(/^Description/), { target: { value: "My draft" } });
    expect(notice()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "reload" }));
    expect((await screen.findByRole("alert")).textContent).toContain("This event changed since you opened it.");
    expect(value(/^Description/)).toBe("My draft");
    expect(value(/^Title/)).toBe("Coffee Connection");
    expect((screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(screen.getByRole("form", { name: "Edit Renamed in another tab" }));
    fireEvent.click(screen.getByRole("button", { name: "Load the latest" }));
    expect(save).not.toHaveBeenCalled();
    expect(notice()).toBeNull();
    expect(value(/^Title/)).toBe("Renamed in another tab");
    expect(value(/^Address/)).toBe("The garden");
    expect(value(/^Description/)).toBe("Bring a friend");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent()).toMatchObject({ version: 4, event: { title: "Renamed in another tab", location: "The garden" } });
  });

  it("another tab's new web address is a change like any other, and the form's own is shown as it was saved", async () => {
    save.mockResolvedValue({ ...event, slug: "coffee-morning", version: 4, notified: 0 });
    renderWithQueries(<Reloaded next={{ ...event, slug: "moved-elsewhere", version: 5 }} />);
    fireEvent.change(screen.getByLabelText(/^Web address/), { target: { value: "Coffee Morning!" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Saved");
    expect(value(/^Web address/)).toBe("coffee-morning");
    fireEvent.change(screen.getByLabelText(/^Description/), { target: { value: "My draft" } });
    fireEvent.click(screen.getByRole("button", { name: "reload" }));
    expect((await screen.findByRole("alert")).textContent).toContain("This event changed since you opened it.");
    expect(value(/^Description/)).toBe("My draft");
  });

  it("a copy that comes back with the same version and other details is a change too", async () => {
    // Made in Cal itself, or read while another save was still on its way there.
    renderWithQueries(<Reloaded next={{ ...event, slug: "renamed-meanwhile" }} />);
    fireEvent.change(screen.getByLabelText(/^Description/), { target: { value: "My draft" } });
    fireEvent.click(screen.getByRole("button", { name: "reload" }));
    expect((await screen.findByRole("alert")).textContent).toContain("This event changed since you opened it.");
    fireEvent.click(screen.getByRole("button", { name: "Load the latest" }));
    expect(value(/^Web address/)).toBe("renamed-meanwhile");
    expect(notice()).toBeNull();
  });

  it("moves on without a word for a change it follows by itself: Publish above it, or where people RSVP", async () => {
    save.mockResolvedValue({ ...event, version: 5 });
    renderWithQueries(<Reloaded next={{ ...event, visibility: "members", rsvp: { place: "partiful", url: "https://partiful.com/e/abc", lumaId: null }, version: 4 }} />);
    fireEvent.change(screen.getByLabelText(/^Description/), { target: { value: "My draft" } });
    fireEvent.click(screen.getByRole("button", { name: "reload" }));
    expect(notice()).toBeNull();
    expect(value(/^Description/)).toBe("My draft");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent()).toMatchObject({ version: 4, event: { description: "My draft", visibility: "members" } });
    expect(sent().event).not.toHaveProperty("rsvp");
  });

  it("after its own save, sends the version that save was given, also before the page has read the event again", async () => {
    save.mockResolvedValue({ ...event, title: "Coffee, renamed", version: 4, notified: 0 });
    renderWithQueries(<EventEditorForm event={event} />);
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Coffee, renamed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Saved");
    expect(notice()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect([sent(0).version, sent(1).version]).toEqual([3, 4]);
  });

  it("a save the server refused as older shows its words, and the event read again decides what happens next", async () => {
    save.mockRejectedValueOnce(new Error(EVENT_CHANGED)).mockResolvedValue({ ...event, version: 5 });
    renderWithQueries(<Reloaded next={{ ...event, version: 4 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect((await screen.findByRole("alert")).textContent).toBe(EVENT_CHANGED);
    // Read again, nothing the form holds had changed (a save that failed part-way took the number): it can be sent again.
    fireEvent.click(screen.getByRole("button", { name: "reload" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect([sent(0).version, sent(1).version]).toEqual([3, 4]);
  });
});

describe("where people RSVP", () => {
  const luma = { place: "luma" as const, url: "https://luma.com/abc", lumaId: "evt-Ab12" };
  const upcoming = { ...event, startTime: "2099-01-08T14:00:00.000Z", endTime: "2099-01-08T15:30:00.000Z" };
  beforeEach(() => {
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    save.mockResolvedValue(event);
    rsvps.mockResolvedValue([]);
    waitlist.mockResolvedValue([{ id: 1, name: "Rosa", email: "rosa@x.test", member: false, createdAt: "2026-12-01T00:00:00Z" }]);
  });

  it.each([["our site", undefined], ["Luma", luma]])("a save that leaves it alone says nothing about it (%s), so an old tab can't undo another admin's choice", async (_name, rsvp) => {
    renderWithQueries(<EventEditorForm event={{ ...event, rsvp }} />);
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "New title" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event).not.toHaveProperty("rsvp");
  });
  it("goes back to our site when that is chosen", async () => {
    renderWithQueries(<EventEditorForm event={{ ...event, rsvp: luma }} />);
    chooseValue(screen.getByLabelText(/^Where people RSVP/), "site");
    expect(screen.queryByLabelText(/RSVP link/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event.rsvp).toBeNull();
  });
  it("follows a link set elsewhere (Eve, another tab), and a refetch that changes nothing keeps what is being typed", () => {
    function Reloaded() {
      const [rsvp, setRsvp] = React.useState<typeof luma | null>(null);
      return <><button type="button" onClick={() => setRsvp({ ...luma })}>reload</button><EventEditorForm event={{ ...event, rsvp }} /></>;
    }
    renderWithQueries(<Reloaded />);
    const reload = () => fireEvent.click(screen.getByRole("button", { name: "reload" }));
    reload();
    const link = screen.getByLabelText<HTMLInputElement>(/^Luma RSVP link/);
    expect(link.value).toBe(luma.url);
    fireEvent.change(link, { target: { value: "https://luma.com/new" } });
    reload();
    expect(link.value).toBe("https://luma.com/new");
  });
  it("takes Luma's link and embed code, keeping only the id", async () => {
    renderWithQueries(<EventEditorForm event={event} />);
    chooseValue(screen.getByLabelText(/^Where people RSVP/), "luma");
    fireEvent.change(screen.getByLabelText(/^Luma RSVP link/), { target: { value: "https://lu.ma/abc?tk=mine" } });
    fireEvent.change(screen.getByLabelText(/^Luma embed code/), { target: { value: `<iframe src="https://luma.com/embed/event/evt-Ab12/simple">` } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event.rsvp).toEqual({ place: "luma", url: "https://lu.ma/abc", lumaId: "evt-Ab12" });
  });
  it("refuses another place's link beside its field, and sends nothing", async () => {
    renderWithQueries(<EventEditorForm event={event} />);
    chooseValue(screen.getByLabelText(/^Where people RSVP/), "partiful");
    expect(screen.queryByLabelText(/^Luma embed code/)).toBeNull();
    const link = screen.getByLabelText(/^Partiful RSVP link/);
    fireEvent.change(link, { target: { value: "https://luma.com/abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(link.getAttribute("aria-invalid")).toBe("true"));
    expect(save).not.toHaveBeenCalled();
  });
  it("says how many already answered here before it moves, and what it can't do", () => {
    renderWithQueries(<EventEditorForm event={{ ...upcoming, maybeCount: 1, waiting: 2, visibility: "members" }} />);
    chooseValue(screen.getByLabelText(/^Where people RSVP/), "partiful");
    const note = screen.getByText(/already answered here/).textContent;
    expect(note).toMatch(/3 going, 1 maybe and 2 on the waitlist already answered here/);
    expect(note).toMatch(/Nothing is moved or deleted/);
    expect(screen.getByText(/Anyone with the Partiful link can open it there/)).toBeTruthy();
  });
  it("Publish says nothing about it; a duplicate starts without one", async () => {
    const { unmount } = renderWithQueries(<PublishBar event={{ ...event, visibility: "draft", rsvp: luma }} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event).not.toHaveProperty("rsvp");
    unmount();
    save.mockClear();
    renderWithQueries(<EventEditorForm template={{ ...event, rsvp: luma }} />);
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event.rsvp).toBeNull();
  });
  it("offers nothing the server refuses: no adding an RSVP, no moving up the waitlist", async () => {
    const full = { ...upcoming, rsvp: luma, capacity: 3, spotsLeft: 1, waiting: 1 };
    const { container } = renderWithQueries(<><RsvpTable event={full} /><WaitlistCard event={full} /></>);
    expect(await screen.findByText("Rosa")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add an RSVP" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add as going/ })).toBeNull();
    expect(container.textContent).not.toMatch(/spot is open/i);
    expect(screen.getByText(/People RSVP on Luma/)).toBeTruthy();
  });
  it("the list names the place instead of calling it full", () => {
    renderWithQueries(<AdminEventsTable events={[{ ...upcoming, rsvp: luma, spotsLeft: 0, waiting: 0 }]} caption="Upcoming events" />);
    expect(screen.getByText("RSVP on Luma")).toBeTruthy();
    expect(screen.queryByText("Full")).toBeNull();
  });
  it("cancelling reminds the admin that Luma's guests must be told there", () => {
    renderWithQueries(<CancelEventDialog event={{ ...upcoming, rsvp: luma }} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel event" }));
    expect(screen.getByText("Guests on Luma must be told there.")).toBeTruthy();
  });
});

describe("the review's fixes (TWCN-21, ADM)", () => {
  const upcoming = { ...event, startTime: "2099-01-08T14:00:00.000Z", endTime: "2099-01-08T15:30:00.000Z" };

  it("a save the checks refuse puts focus on the first field they name, in the form's order (ADM-3)", async () => {
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    renderWithQueries(<EventEditorForm />);
    const save = screen.getByRole("button", { name: "Save draft" });
    save.focus();
    fireEvent.click(save);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/^Title/)));
    expect(screen.getByLabelText(/^Title/).getAttribute("aria-invalid")).toBe("true");
    // With a title, the next one it names: the start.
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Supper" } });
    fireEvent.click(save);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/^Starts/)));
    expect(save).not.toBe(document.activeElement);
  });

  it("an appointment type's refused save focuses its first named field too (ADM-3)", async () => {
    renderWithQueries(<EventTypeEditor onDone={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/^Title/)));
  });

  it("with nobody going, maybe or waiting, cancelling promises no email and asks for no note (ADM-8); its button is wine (ADM-21)", () => {
    renderWithQueries(<CancelEventDialog event={{ ...upcoming, goingCount: 0, maybeCount: 0, waiting: 0 }} />);
    const open = screen.getByRole("button", { name: "Cancel event" });
    expect(open.className).toMatch(/twc-btn--danger/);
    fireEvent.click(open);
    expect(screen.queryByRole("button", { name: "Cancel and email" })).toBeNull();
    expect(screen.queryByLabelText(/A note for them/)).toBeNull();
    expect(screen.getAllByRole("button", { name: "Cancel event" })).toHaveLength(2);
  });

  it("with someone to tell, it still asks for the note and says it emails", () => {
    renderWithQueries(<CancelEventDialog event={{ ...upcoming, goingCount: 0, maybeCount: 0, waiting: 1 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel event" }));
    expect(screen.getByRole("button", { name: "Cancel and email" })).toBeTruthy();
    expect(screen.getByLabelText(/A note for them/)).toBeTruthy();
  });

  it("tickets paid online are refunded by email, so a cancel with no RSVPs still says it emails", () => {
    renderWithQueries(<CancelEventDialog event={{ ...upcoming, goingCount: 0, maybeCount: 0, waiting: 0, access: { kind: "ticketed", memberPrice: "10", guestPrice: "15", online: true } }} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel event" }));
    expect(screen.getByRole("button", { name: "Cancel and email" })).toBeTruthy();
  });
});

describe("unsaved changes (audit A-48)", () => {
  const unsaved = () => guard.mock.calls.filter(([, what]) => what === "this event").at(-1)?.[0];

  it("are guarded once the admin types, and no longer once they are saved", async () => {
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    save.mockResolvedValue({ ...event, title: "Coffee Club", version: 4 });
    renderWithQueries(<EventEditorForm event={event} />);
    expect(unsaved()).toBe(false);
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Coffee Club" } });
    expect(unsaved()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(unsaved()).toBe(false));
  });

  it("stay clean when the page changes the event's visibility (Publish above the form)", () => {
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    function Reload() {
      const [visibility, setVisibility] = React.useState<EventVisibility>("public");
      return <><button type="button" onClick={() => setVisibility("members")}>reload</button><EventEditorForm event={{ ...event, visibility }} /></>;
    }
    renderWithQueries(<Reload />);
    fireEvent.click(screen.getByRole("button", { name: "reload" }));
    expect(unsaved()).toBe(false);
  });

  it("stay guarded when the admin types while a save is on its way", async () => {
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    let answer!: (value: AdminCalEvent) => void;
    save.mockReturnValue(new Promise<AdminCalEvent>((r) => { answer = r; }));
    renderWithQueries(<EventEditorForm event={event} />);
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Coffee Club" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText(/^Address/), { target: { value: "The bakery" } });
    answer({ ...event, title: "Coffee Club", version: 4 });
    await waitFor(() => expect(screen.getByText("Saved")).toBeTruthy());
    expect(unsaved()).toBe(true);
  });

  it("a new event titled like one of the site's own pages needs a web address of its own before anything is saved", async () => {
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    save.mockResolvedValue({ ...event, title: "Host", version: 1 });
    renderWithQueries(<EventEditorForm />);
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Host" } });
    fireEvent.change(screen.getByLabelText(/^Starts/), { target: { value: "2030-03-01T19:00" } });
    fireEvent.change(screen.getByLabelText(/^Ends/), { target: { value: "2030-03-01T21:00" } });
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }));
    expect(await screen.findByText(/The site already has a page at the web address this title makes/)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/^Web address/)));
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/^Web address/), { target: { value: "open-house" } });
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(sent(0).event).toMatchObject({ title: "Host", slug: "open-house" });
  });

  it("leave a new event's next save changing the event its first save created, never creating a second one", async () => {
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    let answer!: (value: AdminCalEvent) => void;
    save.mockReturnValueOnce(new Promise<AdminCalEvent>((r) => { answer = r; }));
    renderWithQueries(<EventEditorForm />);
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Supper" } });
    fireEvent.change(screen.getByLabelText(/^Starts/), { target: { value: "2030-03-01T19:00" } });
    fireEvent.change(screen.getByLabelText(/^Ends/), { target: { value: "2030-03-01T21:00" } });
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText(/^Address/), { target: { value: "The bakery" } });
    fireEvent.change(screen.getByLabelText(/^Web address/), { target: { value: "supper-club" } });
    answer({ ...event, title: "Supper", version: 1 });
    await waitFor(() => expect(screen.getByText("Saved")).toBeTruthy());
    expect(unsaved()).toBe(true);
    save.mockResolvedValueOnce({ ...event, title: "Supper", location: "The bakery", version: 2 });
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(sent(0).uid).toBeUndefined();
    expect(sent(1)).toMatchObject({ uid: "evt1", version: 1, event: { location: "The bakery", slug: "supper-club" } });
  });

  it("leave a new event's untouched web address the one its first save made, whatever else was typed during it", async () => {
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    let answer!: (value: AdminCalEvent) => void;
    save.mockReturnValueOnce(new Promise<AdminCalEvent>((r) => { answer = r; }));
    renderWithQueries(<EventEditorForm />);
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Supper" } });
    fireEvent.change(screen.getByLabelText(/^Starts/), { target: { value: "2030-03-01T19:00" } });
    fireEvent.change(screen.getByLabelText(/^Ends/), { target: { value: "2030-03-01T21:00" } });
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Late supper" } });
    answer({ ...event, slug: "supper", title: "Supper", version: 1 });
    await waitFor(() => expect(screen.getByText("Saved")).toBeTruthy());
    save.mockResolvedValueOnce({ ...event, slug: "supper", title: "Late supper", version: 2 });
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(sent(1)).toMatchObject({ uid: "evt1", event: { title: "Late supper", slug: "supper" } });
  });

  it("are dropped with the draft when the admin loads the latest copy", async () => {
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    function Reload() {
      const [current, setCurrent] = React.useState(event);
      return <><button type="button" onClick={() => setCurrent({ ...event, title: "Renamed in Cal", version: 4 })}>reload</button><EventEditorForm event={current} /></>;
    }
    renderWithQueries(<Reload />);
    fireEvent.change(screen.getByLabelText(/^Address/), { target: { value: "The bakery" } });
    expect(unsaved()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "reload" }));
    fireEvent.click(await screen.findByRole("button", { name: "Load the latest" }));
    expect(unsaved()).toBe(false);
  });
});

describe("paid at the door (SYE-69)", () => {
  const ticketed = { ...event, access: { kind: "ticketed" as const, memberPrice: "$15", guestPrice: "$30" } };
  beforeEach(() => { list.mockResolvedValue({ events: [], total: 0, categories: [] }); save.mockResolvedValue(event); });

  it("is offered on a ticketed event only, and sent with its prices when ticked", async () => {
    const { unmount } = renderWithQueries(<EventEditorForm event={event} />);
    expect(screen.queryByRole("switch", { name: /Paid at the door/ })).toBeNull();
    unmount();
    renderWithQueries(<EventEditorForm event={ticketed} />);
    const door = screen.getByRole("switch", { name: /Paid at the door/ });
    expect(door.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(door);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event.access).toEqual({ kind: "ticketed", memberPrice: "$15", guestPrice: "$30", memberCents: 1500, guestCents: 3000, atDoor: true });
  });

  it("opens ticked when stored, and unticking it sends the event ticketed as before", async () => {
    renderWithQueries(<EventEditorForm event={{ ...ticketed, access: { ...ticketed.access, atDoor: true } }} />);
    const door = screen.getByRole("switch", { name: /Paid at the door/ });
    expect(door.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(door);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event.access).toEqual({ kind: "ticketed", memberPrice: "$15", guestPrice: "$30", memberCents: 1500, guestCents: 3000 });
  });

  it("sell tickets online (SYE-79): one of online and at the door, and sent with the amounts", async () => {
    renderWithQueries(<EventEditorForm event={{ ...ticketed, access: { ...ticketed.access, atDoor: true } }} />);
    const [door, online] = [screen.getByRole("switch", { name: /Paid at the door/ }), screen.getByRole("switch", { name: /Sell tickets online/ })];
    expect(online.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(/Leave it blank and no guest price is shown; sold online, no guest ticket is offered\./)).toBeTruthy();
    fireEvent.click(online);
    expect([door.getAttribute("aria-checked"), online.getAttribute("aria-checked")]).toEqual(["false", "true"]);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event.access).toEqual({ kind: "ticketed", memberPrice: "$15", guestPrice: "$30", memberCents: 1500, guestCents: 3000, online: true });
    fireEvent.click(door);
    expect([door.getAttribute("aria-checked"), online.getAttribute("aria-checked")]).toEqual(["true", "false"]);
  });
});
