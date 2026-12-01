// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { chooseValue, renderWithQueries } from "@/test/dom";
import { matchCategory, nextWeekly } from "./admin-state";
import { AdminEventsTable, CancelEventDialog, EventEditorForm, PublishBar, RsvpTable, WaitlistCard } from "./admin-ui";
import type { AdminCalEvent, EventVisibility } from "./types";

const { save, list, rsvps, waitlist } = vi.hoisted(() => ({ save: vi.fn(), list: vi.fn(), rsvps: vi.fn(), waitlist: vi.fn() }));
vi.mock("./fns", async (original) => ({
  ...(await original<typeof import("./fns")>()), saveCalEventFn: save, adminCalEventsFn: list, adminCalRsvpsFn: rsvps, adminCalWaitlistFn: waitlist,
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()), useNavigate: () => vi.fn(),
  Link: (await import("@/test/dom")).routerStubs.Link,
}));

const event: AdminCalEvent = {
  uid: "evt1", slug: "coffee-connection", title: "Coffee Connection", description: "Bring a friend", category: "Coffee", coverImageUrl: null, coverSrc: null,
  startTime: "2020-01-08T14:00:00.000Z", endTime: "2020-01-08T15:30:00.000Z", timeZone: "America/New_York", location: "Café", capacity: 12,
  status: "SCHEDULED", host: { name: "Host", username: "twc" }, goingCount: 3, maybeCount: 0, spotsLeft: 9, attendees: [], visibility: "public", showAttendees: true,
};
const sent = () => save.mock.calls[0][0].data as { uid?: string; event: Record<string, unknown> };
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
    expect(sent().event.visibility).toBe("link");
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
    expect(body.event).toMatchObject({ title: "Coffee Connection", slug: "coffee-connection-2020-01-15", visibility: "link", capacity: 12, location: "Café", category: "Coffee" });
  });
});

describe("publishing", () => {
  it("puts a draft on the calendar and changes nothing else", async () => {
    save.mockResolvedValue(event);
    renderWithQueries(<PublishBar event={{ ...event, visibility: "link" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().uid).toBe("evt1");
    expect(sent().event).toMatchObject({ visibility: "public", title: "Coffee Connection", slug: "coffee-connection", capacity: 12, startTime: event.startTime });
  });

  it("can go to members only, in one press", async () => {
    save.mockResolvedValue(event);
    renderWithQueries(<PublishBar event={{ ...event, visibility: "link" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish to members only" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event).toMatchObject({ visibility: "members", title: "Coffee Connection" });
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
      const [visibility, setVisibility] = React.useState<EventVisibility>("link");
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
    const { queryClient } = renderWithQueries(<><EventEditorForm event={event} /><PublishBar event={{ ...event, visibility: "link" }} /></>);
    const again = vi.spyOn(queryClient, "invalidateQueries");
    for (const name of ["Save changes", "Publish to members only"]) {
      again.mockClear();
      fireEvent.click(screen.getByRole("button", { name }));
      await screen.findAllByRole("alert");
      await waitFor(() => expect(again, name).toHaveBeenCalledWith({ queryKey: ["cal"] }));
    }
  });

  it("shows nothing for a published or cancelled event", () => {
    const { container } = renderWithQueries(<><PublishBar event={event} /><PublishBar event={{ ...event, visibility: "link", status: "CANCELLED" }} /></>);
    expect(container.textContent).toBe("");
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
    const { unmount } = renderWithQueries(<PublishBar event={{ ...event, visibility: "link", rsvp: luma }} />);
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
