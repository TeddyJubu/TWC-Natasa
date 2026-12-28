// @vitest-environment jsdom
// Bring a guest's three faces: the event page's form (nothing when the server says off), the guest's accept page (the
// waiver, an unticked box, the words she read sent back) and the admin's waiver field (emptying it asks first).
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { paragraph, renderWithQueries } from "@/test/dom";
import type { BringGuestView, GuestInviteView } from "./guest-invites";

const calls: { fn: string; data?: unknown }[] = [];
let view: BringGuestView = { state: "off" };
let reads = 0;
let invite: GuestInviteView | null = null;
let accepted: unknown = { emailed: true };
let savedWords = "Old words";
let waiverDown = false;
vi.mock("./fns", () => ({
  bringGuestFn: async () => { reads += 1; return view; },
  inviteGuestFn: async ({ data }: { data: { name: string; email: string } }) => {
    calls.push({ fn: "invite", data });
    view = { state: "invited", title: "Coffee", guest: { name: data.name, email: data.email }, acceptedAt: null };
    return view;
  },
  withdrawGuestFn: async ({ data }: { data: unknown }) => { calls.push({ fn: "withdraw", data }); view = { state: "open", title: "Coffee" }; },
  openGuestInviteFn: async () => invite,
  acceptGuestInviteFn: async ({ data }: { data: unknown }) => {
    calls.push({ fn: "accept", data });
    if (accepted instanceof Error) throw accepted;
    return accepted;
  },
  adminGuestWaiverFn: async () => { if (waiverDown) throw new Error("offline"); return ({ body: savedWords, updatedAt: "2026-12-01T00:00:00.000Z", invited: 3, accepted: 1 }); },
  setGuestWaiverFn: async ({ data }: { data: { body: string } }) => {
    calls.push({ fn: "save", data });
    return { body: data.body.trim(), updatedAt: "2026-12-07T00:00:00.000Z", invited: 3, accepted: 1 };
  },
}));
const confirm = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/app/layout/confirm", () => ({ askConfirm: confirm }));
vi.mock("@/app/layout/unsaved-guard", () => ({ useUnsavedGuard: () => {} }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
afterEach(() => { cleanup(); calls.length = 0; confirm.mockClear(); });

const { BringAGuest } = await import("./BringAGuest");
const { GuestWaiverPanel } = await import("./AdminGuestWaiver");
const { Route } = await import("@/routes/guest");
const GuestPage = Route.options.component!;

describe("BringAGuest", () => {
  it("says a cancelled event closed the invitation, with nothing left to withdraw", async () => {
    view = { state: "invited", title: "Coffee", guest: { name: "Fran Friend", email: "f@x.test" }, acceptedAt: null, cancelled: true };
    renderWithQueries(<BringAGuest eventUid="ev-1" />);
    expect(await screen.findByText(/This event was cancelled, so Fran’s invitation is closed/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("renders nothing while the server says off", async () => {
    view = { state: "off" };
    reads = 0;
    const { container } = renderWithQueries(<BringAGuest eventUid="ev-1" />);
    await waitFor(() => expect(reads).toBe(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(container.textContent).toBe("");
  });

  it("says which plan has it to a Guest-tier account", async () => {
    view = { state: "locked", locked: "Bring a guest comes with Member. Become a Member." };
    renderWithQueries(<BringAGuest eventUid="ev-1" />);
    expect(await screen.findByText(paragraph("Bring a guest comes with Member. Become a Member."))).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("checks both fields at once, sends the invitation, and withdraws it after asking", async () => {
    view = { state: "open", title: "Coffee" };
    renderWithQueries(<BringAGuest eventUid="ev-1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Send her invitation" }));
    expect(screen.getByText("Please give her name.")).toBeTruthy();
    expect(screen.getByText("Please enter her email address.")).toBeTruthy();
    expect(calls).toEqual([]);
    fireEvent.change(screen.getByLabelText("Her name"), { target: { value: " Fran Friend " } });
    fireEvent.change(screen.getByLabelText("Her email"), { target: { value: "fran@x.test" } });
    const send = screen.getByRole("button", { name: "Send her invitation" });
    send.focus();
    fireEvent.click(send);
    expect(await screen.findByText(/You invited Fran Friend \(fran@x.test\)/)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Bring a guest" }))); // the form is gone
    expect(calls).toEqual([{ fn: "invite", data: { eventUid: "ev-1", name: "Fran Friend", email: "fran@x.test" } }]);
    fireEvent.click(screen.getByRole("button", { name: "Withdraw the invitation" }));
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(calls.at(-1)).toEqual({ fn: "withdraw", data: { eventUid: "ev-1" } }));
    expect(await screen.findByRole("button", { name: "Send her invitation" })).toBeTruthy();
  });

  it("shows an accepted guest with no way to withdraw", async () => {
    view = { state: "invited", title: "Coffee", guest: { name: "Fran Friend", email: "fran@x.test" }, acceptedAt: "2026-12-07T10:00:00.000Z" };
    renderWithQueries(<BringAGuest eventUid="ev-1" />);
    expect(await screen.findByText(/Fran Friend accepted your invitation/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("the guest's page", () => {
  const open = (hash: string) => { window.location.hash = hash; return renderWithQueries(<GuestPage />); };
  const view0: GuestInviteView = {
    guestName: "Fran Friend", memberName: "Maya Morales", waiver: "I come at my own risk.\nPhotos may be taken.",
    event: { title: "Coffee Connection", startTime: "2026-12-14T15:00:00.000Z", endTime: "2026-12-14T17:00:00.000Z", timeZone: "America/New_York", location: "Kinship Coffee" },
  };

  it("shows who invited her, the waiver, and accepts only with the box ticked, sending the words she read", async () => {
    invite = view0;
    accepted = { emailed: true };
    open("#token=abc");
    expect(await screen.findByRole("heading", { name: "Coffee Connection" })).toBeTruthy();
    expect(screen.getByText(/Maya Morales has invited you as her guest/)).toBeTruthy();
    expect(screen.getByRole("document").textContent).toBe(view0.waiver);
    const box = screen.getByRole("checkbox") as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Accept and RSVP" }));
    expect(screen.getByText("Please tick the box to accept the waiver.")).toBeTruthy();
    expect(calls).toEqual([]);
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Accept and RSVP" }));
    const going = await screen.findByRole("heading", { name: "You’re going." });
    await waitFor(() => expect(document.activeElement).toBe(going));
    expect(calls).toEqual([{ fn: "accept", data: { token: "abc", attempt: expect.any(String), waiver: view0.waiver } }]);
  });

  it("says a refusal beside the button and keeps the form; without an email it says she's on the list", async () => {
    invite = view0;
    accepted = Object.assign(new Error("This event is full now. Ask the member who invited you about the next one."), { code: "EVENT_FULL" });
    open("#token=full");
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Accept and RSVP" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/This event is full now/);
    expect(screen.getByRole("button", { name: "Accept and RSVP" })).toBeTruthy();
    accepted = { emailed: false };
    fireEvent.click(screen.getByRole("button", { name: "Accept and RSVP" }));
    expect(await screen.findByText(/You’re on the list\. See you there\./)).toBeTruthy();
  });

  it("says the same for a link that opens nothing, and asks for the full link without a token", async () => {
    invite = null;
    open("#token=used");
    expect(await screen.findByText(/This invitation isn’t open/)).toBeTruthy();
    cleanup();
    open("");
    expect(await screen.findByText(/This link isn’t complete/)).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Your invitation" })).toBeTruthy();
  });
});

describe("the admin's waiver", () => {
  it("shows another admin's newer words beside an edit in progress, and a save then is made over them knowingly", async () => {
    const { queryClient } = renderWithQueries(<GuestWaiverPanel />);
    fireEvent.change(await screen.findByLabelText(/Waiver/), { target: { value: "Old words, and mine" } });
    savedWords = "Old words, and theirs";
    await queryClient.invalidateQueries();
    expect(await screen.findByText("Old words, and theirs")).toBeTruthy();
    expect((screen.getByLabelText(/Waiver/) as HTMLTextAreaElement).value).toBe("Old words, and mine");
    fireEvent.click(screen.getByRole("button", { name: "Save waiver" }));
    await waitFor(() => expect(calls).toEqual([{ fn: "save", data: { body: "Old words, and mine", was: "Old words, and theirs" } }]));
    savedWords = "Old words";
  });
  it("keeps what she typed when a later read of the saved words fails", async () => {
    const { queryClient } = renderWithQueries(<GuestWaiverPanel />);
    fireEvent.change(await screen.findByLabelText(/Waiver/), { target: { value: "Typed for ten minutes" } });
    waiverDown = true;
    await queryClient.invalidateQueries();
    waiverDown = false;
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect((screen.getByLabelText(/Waiver/) as HTMLTextAreaElement).value).toBe("Typed for ten minutes");
  });
  it("saves the words, and asks before emptying it", async () => {
    renderWithQueries(<GuestWaiverPanel />);
    const field = await screen.findByLabelText(/Waiver/);
    expect(screen.getByText(/Bring a guest is on\. 3 invitations so far, 1 accepted\./)).toBeTruthy();
    fireEvent.change(field, { target: { value: "New words" } });
    fireEvent.click(screen.getByRole("button", { name: "Save waiver" }));
    await waitFor(() => expect(calls).toEqual([{ fn: "save", data: { body: "New words", was: "Old words" } }]));
    expect(await screen.findByText("Saved")).toBeTruthy();
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.change(await screen.findByLabelText(/Waiver/), { target: { value: "  " } });
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "Save waiver" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toHaveLength(1);
  });
});
