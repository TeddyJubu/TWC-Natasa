// @vitest-environment jsdom
// The admin RSVP controls: adding an RSVP, filtering the list and downloading its CSV, and moving a waitlisted person to going.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { chooseValue, renderWithQueries } from "@/test/dom";

const { rsvps, waitlist, add } = vi.hoisted(() => ({ rsvps: vi.fn(), waitlist: vi.fn(), add: vi.fn() }));
vi.mock("./fns", async (original) => ({
  ...(await original<typeof import("./fns")>()),
  adminCalRsvpsFn: rsvps, adminCalWaitlistFn: waitlist, addCalRsvpFn: add,
  adminBusinessesFn: vi.fn().mockResolvedValue([]),
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()), useNavigate: () => vi.fn(),
  Link: (await import("@/test/dom")).routerStubs.Link,
}));

import { Refusal } from "@/app/refusal";
import { ConfirmHost } from "@/app/layout/ConfirmHost";
import { UNREACHABLE } from "@/app/api";
import { AddRsvpDialog, RsvpTable, WaitlistCard } from "./admin-ui";
import type { AdminCalEvent } from "./types";

const event: AdminCalEvent = {
  uid: "evt1", slug: "coffee-connection", title: "Coffee Connection", description: null, category: "Coffee", coverImageUrl: null, coverSrc: null,
  startTime: "2099-01-08T14:00:00.000Z", endTime: "2099-01-08T15:30:00.000Z", timeZone: "America/New_York", location: "Café", capacity: 12,
  status: "SCHEDULED", host: { name: "Host", username: "twc" }, goingCount: 1, maybeCount: 1, spotsLeft: 10, waiting: 1, attendees: [], visibility: "public", showAttendees: true, version: 0,
};
const rsvp = (n: number, name: string, status: "GOING" | "MAYBE" | "NOT_GOING") => ({
  uid: `r${n}`, name, email: `g${n}@x.test`, status, plusOnes: 0, note: "", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
});

const textOf = (blob: Blob) => new Promise<string>((done) => { const reader = new FileReader(); reader.onload = () => done(String(reader.result)); reader.readAsText(blob); });

beforeEach(() => {
  rsvps.mockReset();
  waitlist.mockReset();
  add.mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Add an RSVP", () => {
  it("fills the dialog and submits the checked RSVP, then closes it", async () => {
    add.mockResolvedValue({ uid: "r9" });
    renderWithQueries(<AddRsvpDialog event={event} />);
    fireEvent.click(screen.getByRole("button", { name: "Add an RSVP" }));
    const dialog = await screen.findByRole("dialog", { name: "Add an RSVP" });
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: "Rosa Diaz" } });
    fireEvent.change(within(dialog).getByLabelText(/^Email/), { target: { value: "rosa@x.test" } });
    chooseValue(within(dialog).getByLabelText("Answer"), "MAYBE");
    fireEvent.change(within(dialog).getByLabelText("Guests"), { target: { value: "2" } });
    fireEvent.change(within(dialog).getByLabelText("Note"), { target: { value: "Window seat" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add RSVP" }));
    await waitFor(() => expect(add).toHaveBeenCalledWith({
      data: { uid: "evt1", rsvp: { name: "Rosa Diaz", email: "rosa@x.test", status: "MAYBE", plusOnes: 2, note: "Window seat" } },
    }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add an RSVP" })).toBeNull());
  });

  it("says a lost connection in the site's own words, and opens again without it", async () => {
    add.mockRejectedValue(new TypeError("Failed to fetch"));
    renderWithQueries(<AddRsvpDialog event={event} />);
    fireEvent.click(screen.getByRole("button", { name: "Add an RSVP" }));
    const dialog = await screen.findByRole("dialog", { name: "Add an RSVP" });
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: "Rosa Diaz" } });
    fireEvent.change(within(dialog).getByLabelText(/^Email/), { target: { value: "rosa@x.test" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add RSVP" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(UNREACHABLE);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add an RSVP" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Add an RSVP" }));
    expect(within(await screen.findByRole("dialog", { name: "Add an RSVP" })).queryByRole("alert")).toBeNull();
  });
});

describe("RSVP list", () => {
  it("filters by Show and downloads only the shown rows as CSV", async () => {
    rsvps.mockResolvedValue([rsvp(1, "Rosa Diaz", "GOING"), rsvp(2, "Mo Chen", "MAYBE")]);
    let blob: Blob | undefined;
    const createObjectURL = vi.fn((b: Blob) => { blob = b; return "blob:rsvps"; });
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("coffee-connection-rsvps.csv");
    });
    renderWithQueries(<RsvpTable event={event} />);
    expect(await screen.findByText("Rosa Diaz")).toBeTruthy();
    expect(screen.getByText("Mo Chen")).toBeTruthy();

    chooseValue(screen.getByLabelText("Show"), "MAYBE");
    await waitFor(() => expect(screen.queryByText("Rosa Diaz")).toBeNull());
    expect(screen.getByText("Mo Chen")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(createObjectURL).toHaveBeenCalled();
    const csv = await textOf(blob!);
    expect(csv).toContain("Mo Chen");
    expect(csv).toContain("Maybe");
    expect(csv).not.toContain("Rosa Diaz");
  });
});

describe("Waitlist", () => {
  it("Add as going makes the waitlisted person an RSVP marked going", async () => {
    waitlist.mockResolvedValue([{ id: 1, name: "Rosa Diaz", email: "rosa@x.test", member: false, createdAt: "2026-12-01T00:00:00Z" }]);
    add.mockResolvedValue({ uid: "r9" });
    renderWithQueries(<WaitlistCard event={{ ...event, capacity: 2, spotsLeft: 1, waiting: 1 }} />);
    expect(await screen.findByText(/A spot is open\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Add as going/ }));
    await waitFor(() => expect(add).toHaveBeenCalledWith({
      data: { uid: "evt1", rsvp: { name: "Rosa Diaz", email: "rosa@x.test", status: "GOING" }, waitlisted: true },
    }));
  });

  it("asks the same when it filled up since the page was drawn, then adds her on a yes", async () => {
    waitlist.mockResolvedValue([{ id: 1, name: "Rosa Diaz", email: "rosa@x.test", member: false, createdAt: "2026-12-01T00:00:00Z" }]);
    add.mockReset().mockRejectedValueOnce(new Refusal("This event is full.", 409, "EVENT_FULL")).mockResolvedValue({ uid: "r9" });
    renderWithQueries(<><ConfirmHost /><WaitlistCard event={{ ...event, capacity: 2, spotsLeft: 1, waiting: 1 }} /></>);
    fireEvent.click(await screen.findByRole("button", { name: /Add as going/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("This event is full. Add Rosa Diaz anyway, over its 2 spots?");
    expect(add).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Add as going" }));
    await waitFor(() => expect(add).toHaveBeenCalledTimes(2));
    expect(add.mock.lastCall![0]).toMatchObject({ data: { waitlisted: true, over: true } });
  });

  it("on a full event asks before adding someone over its spots, and reads the list again when she has left it", async () => {
    const rosa = { id: 1, name: "Rosa Diaz", email: "rosa@x.test", member: false, createdAt: "2026-12-01T00:00:00Z" };
    waitlist.mockResolvedValue([rosa]);
    add.mockReset().mockRejectedValue(new Error("She’s no longer on the waitlist, so she wasn’t added."));
    renderWithQueries(<><ConfirmHost /><WaitlistCard event={{ ...event, capacity: 2, spotsLeft: 0, waiting: 1 }} /></>);
    fireEvent.click(await screen.findByRole("button", { name: /Add as going/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("This event is full. Add Rosa Diaz anyway, over its 2 spots?");
    expect(add).not.toHaveBeenCalled();
    waitlist.mockResolvedValue([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Add as going" }));
    expect(await screen.findByText(/She’s no longer on the waitlist/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: /Add as going/ })).toBeNull());
  });
});
