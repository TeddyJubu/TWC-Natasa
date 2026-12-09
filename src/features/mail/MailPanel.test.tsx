// @vitest-environment jsdom
// /admin/mail and the Inbox's Reply by email (design TWCN-17 §6), against faked server functions.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";
import { Refusal } from "@/app/refusal";

vi.mock("@/features/mail/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/admin/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
const guard = vi.hoisted(() => vi.fn<(dirty: boolean, what: string) => void>());
vi.mock("@/app/layout/unsaved-guard", () => ({ useUnsavedGuard: guard }));
const confirm = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/app/layout/confirm", async (orig) => ({ ...(await orig<object>()), askConfirm: confirm }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { MailPanel } from "./MailPanel";
import { greeting, sentWords } from "./words";
import { InboxPanel } from "@/features/admin/panels";

const ACCOUNT = "club.owner@gmail.test";
const summary = (id: string, over: Record<string, unknown> = {}) => ({
  id, from: "Maya Chen <maya@x.test>", to: "info@thewomenscollective.club", subject: `About ${id}`, at: "2026-12-08T10:00:00.000Z",
  unread: true, inbox: true, sent: false, attachments: false, ...over,
});
const overview = (messages = [summary("a"), summary("b", { unread: false, sent: true, inbox: false, to: "rosa@x.test" })], over: Record<string, unknown> = {}) =>
  ({ account: ACCOUNT, connected: true, syncedAt: "2026-12-08T12:00:00.000Z", error: null, messages, more: false, fetching: null, ...over });
const detail = (id: string, over: Record<string, unknown> = {}) => ({
  ...summary(id), unread: false, cc: "", replyTo: "maya@x.test", text: "How do I join?\n<script>x</script>", files: [], link: `https://mail.google.com/mail/?authuser=x#all/t-${id}`, ...over,
});
const counts = (mail: boolean) => ({ inbox: 1, applications: 0, reviews: 0, bookings: 0, mail });
const inboxMessage = { id: "m1", kind: "contact", name: "Rosa Diaz", email: "rosa@x.test", topic: "Press", business: null, collaboration_type: null,
  message: "Hello there", status: "new", created_at: "2026-12-01T09:00:00.000Z", replied_at: null, replied_by: null };

beforeEach(() => { fake.reset(); guard.mockReset(); confirm.mockClear(); window.history.replaceState(null, "", "/admin/mail"); });
afterEach(cleanup);

describe("MailPanel", () => {
  it("offers Connect Gmail until it is connected, and sends the page to Google's consent", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, hash: "" });
    try {
      renderWithQueries(<MailPanel />, [[["admin", "mail", {}], overview([], { connected: false })]]);
      expect(screen.getByText(/Connect club.owner@gmail.test to see the club’s mail here/)).toBeTruthy();
      fake.results = [{ url: "https://accounts.google.com/o/oauth2/v2/auth?state=s" }];
      fireEvent.click(screen.getByRole("button", { name: "Connect Gmail" }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?state=s"));
      expect(fake.calls).toEqual([["connectGmailFn"]]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("says how Connect went, from the address Google's return left, and clears it", async () => {
    window.history.replaceState(null, "", "/admin/mail#gmail-wrong-account");
    renderWithQueries(<MailPanel />, [[["admin", "mail", {}], overview([], { connected: false })]]);
    expect(await screen.findByText(/That Google account isn’t the club’s/)).toBeTruthy();
    expect(window.location.hash).toBe("");
  });

  it("lists the club's mail, opens one as text with its attachments, and archives it in Gmail", async () => {
    renderWithQueries(<MailPanel />, [[["admin", "mail", {}], overview()]]);
    const mail = screen.getByRole("region", { name: "Mail" });
    expect(within(mail).getByText(/In step with Gmail as of/)).toBeTruthy();
    expect(within(mail).getByText("Unread")).toBeTruthy();
    expect(within(mail).getByText("Sent")).toBeTruthy();
    fake.results = [detail("a", { files: [{ part: "1", name: "cv.pdf", size: 120_000, type: "application/pdf" }] })];
    fireEvent.click(within(mail).getByRole("button", { name: /About a/ }));
    await within(mail).findByRole("link", { name: "Open in Gmail" });
    expect(fake.calls).toEqual([["openMailFn", { id: "a" }]]);
    // Plain text: the markup is shown as words, never run.
    expect(within(mail).getByText(/<script>x<\/script>/)).toBeTruthy();
    expect(document.querySelector("script")).toBeNull();
    expect(within(mail).getByRole("link", { name: "Open in Gmail" }).getAttribute("rel")).toBe("noopener noreferrer");
    const file = within(mail).getByRole("link", { name: "cv.pdf" });
    expect(file.getAttribute("href")).toBe("/api/gmail/attachment/a/1");
    expect(file.hasAttribute("download")).toBe(true);
    fake.results = [{ done: true }, overview([summary("a", { inbox: false }), summary("b")])];
    fireEvent.click(within(mail).getByRole("button", { name: "Archive" }));
    // The open message isn't asked again (that would mark it read again): its button turns on Gmail's answer.
    expect(await within(mail).findByRole("button", { name: "Move to inbox" })).toBeTruthy();
    expect(fake.calls.slice(1)).toEqual([["changeMailFn", { id: "a", action: "archive" }], ["mailOverviewFn", {}]]);
  });

  it("replies with only the words, says a missing Sent copy plainly, and keeps a draft while another message is open", async () => {
    renderWithQueries(<MailPanel />, [[["admin", "mail", {}], overview()]]);
    fake.results = [detail("a", { replyTo: "maya.reply@x.test", from: "Maya Chen <maya@x.test>" })];
    fireEvent.click(screen.getByRole("button", { name: /About a/ }));
    expect(await screen.findByText("Reply-To")).toBeTruthy();
    const box = screen.getByLabelText("Reply to maya.reply@x.test");
    fireEvent.change(box, { target: { value: "Half a thought" } });
    expect(guard).toHaveBeenLastCalledWith(true, "your reply");
    fake.results = [detail("b", { replyTo: "rosa@x.test" })];
    fireEvent.click(screen.getByRole("button", { name: /About b/ }));
    await screen.findByLabelText("Reply to rosa@x.test");
    fake.results = [detail("a", { replyTo: "maya.reply@x.test" })];
    fireEvent.click(screen.getByRole("button", { name: /About a/ }));
    const again = await screen.findByLabelText<HTMLTextAreaElement>("Reply to maya.reply@x.test");
    expect(again.value).toBe("Half a thought");
    fake.results = [{ sent: true, copied: false }, overview()];
    fireEvent.click(screen.getAllByRole("button", { name: "Send reply" })[0]!);
    expect(await screen.findByText(/the copy in Gmail’s Sent is missing/)).toBeTruthy();
    expect(fake.calls.find((c) => c[0] === "replyMailFn")).toEqual(["replyMailFn", { id: "a", text: "Half a thought" }]);
    await waitFor(() => expect(guard).toHaveBeenLastCalledWith(false, "your reply"));
  });

  it("says the club's mail is still being fetched, with how far it got, and never asks to reconnect for it", () => {
    renderWithQueries(<MailPanel />, [[["admin", "mail", {}], overview([summary("a")], { syncedAt: null, fetching: { done: 120, total: 387 } })]]);
    expect(screen.getByText(/Fetching the club’s mail from Gmail: 120 of 387 so far/)).toBeTruthy();
    expect(screen.queryByText(/Connect .* again/)).toBeNull();
    expect(screen.queryByText(/failed/)).toBeNull();
    cleanup();
    renderWithQueries(<MailPanel />, [[["admin", "mail", {}], overview([], { syncedAt: null, fetching: { done: 0, total: null } })]]);
    expect(screen.getByText("Fetching the club’s mail from Gmail…")).toBeTruthy();
  });

  it("asks before Disconnect, then disconnects", async () => {
    renderWithQueries(<MailPanel />, [[["admin", "mail", {}], overview()]]);
    fake.results = [{ done: true }, overview([], { connected: false })];
    fireEvent.click(screen.getByRole("button", { name: "Disconnect Gmail" }));
    await waitFor(() => expect(fake.calls[0]).toEqual(["disconnectGmailFn"]));
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/^Disconnect Gmail\?/), "Disconnect", true);
  });

  it("says what Gmail's refusal says, with Try again", async () => {
    fake.results = [new Refusal("Gmail didn’t answer. Try again in a minute.", 502, "GMAIL_UNAVAILABLE"), new Refusal("Gmail didn’t answer. Try again in a minute.", 502, "GMAIL_UNAVAILABLE")];
    renderWithQueries(<MailPanel />);
    expect(await screen.findByText("Gmail didn’t answer. Try again in a minute.")).toBeTruthy();
    fake.results = [overview()];
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("button", { name: /About a/ });
  });
});

describe("Reply by email on the Inbox", () => {
  it("is not there while admin Mail is off", () => {
    renderWithQueries(<InboxPanel />, [[["admin", "inbox"], [inboxMessage]], [["admin", "counts"], counts(false)]]);
    expect(screen.queryByText("Reply by email")).toBeNull();
  });

  it("sends only her message's id and the words, then shows who replied", async () => {
    renderWithQueries(<InboxPanel />, [[["admin", "inbox"], [inboxMessage]], [["admin", "counts"], counts(true)]]);
    const row = screen.getByRole("article", { name: "Rosa Diaz" });
    const box = within(row).getByLabelText("Your reply to rosa@x.test") as HTMLTextAreaElement;
    expect(box.value).toBe("Hi Rosa,\n\n");
    fireEvent.change(box, { target: { value: "Hi Rosa,\n\nYes, let’s talk." } });
    expect(guard).toHaveBeenLastCalledWith(true, "your reply");
    fake.results = [{ sent: true, copied: true }, [{ ...inboxMessage, replied_at: "2026-12-08T12:00:00.000Z", replied_by: "Nat" }]];
    fireEvent.click(within(row).getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(within(screen.getByRole("article", { name: "Rosa Diaz" })).getByText(/Replied .* by Nat/)).toBeTruthy());
    expect(fake.calls[0]).toEqual(["replyToInboxFn", { id: "m1", text: "Hi Rosa,\n\nYes, let’s talk." }]);
  });

  it("greets a plain first name, and says a reply's outcome", () => {
    expect(greeting("Rosa Diaz")).toBe("Hi Rosa,\n\n");
    expect(greeting("http://spam.test")).toBe("Hi,\n\n");
    expect(sentWords({ sent: true, copied: true })).toBe("Sent. It’s in Gmail’s Sent too.");
    expect(sentWords({ sent: true, copied: false })).toMatch(/Don’t send it again/);
  });
});
