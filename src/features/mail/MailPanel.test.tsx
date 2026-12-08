// @vitest-environment jsdom
// /admin/mail and the Inbox's Reply by email (design TWCN-17 §4), against faked server functions.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";
import { Refusal } from "@/app/refusal";

vi.mock("@/features/mail/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/admin/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
const guard = vi.hoisted(() => vi.fn<(dirty: boolean, what: string) => void>());
vi.mock("@/app/layout/unsaved-guard", () => ({ useUnsavedGuard: guard }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { MailPanel } from "./MailPanel";
import { greeting } from "./greeting";
import { InboxPanel } from "@/features/admin/panels";

const summary = (id: string, over: Record<string, unknown> = {}) => ({
  id, direction: "inbound", from: "Maya Chen <maya@x.test>", to: "info@x.test", subject: `About ${id}`, snippet: "How do I join?",
  at: "2026-12-08T10:00:00.000Z", read: false, spam: false, failed: false, ...over,
});
const overview = (messages = [summary("a"), summary("b", { read: true, direction: "outbound", to: "rosa@x.test" })]) =>
  ({ mailboxes: ["info@x.test", "support@x.test"], mailbox: "info@x.test", messages, more: false });
const counts = (mailboxes: string[]) => ({ inbox: 1, applications: 0, reviews: 0, bookings: 0, mailboxes });
const inboxMessage = { id: "m1", kind: "contact", name: "Rosa Diaz", email: "rosa@x.test", topic: "Press", business: null, collaboration_type: null,
  message: "Hello there", status: "new", created_at: "2026-12-01T09:00:00.000Z", replied_at: null, replied_by: null };

beforeEach(() => { fake.reset(); guard.mockReset(); });
afterEach(cleanup);

describe("MailPanel", () => {
  it("lists the mailbox's newest, opens one as text with its Mailflare link, and replies with only the words", async () => {
    renderWithQueries(<MailPanel />, [[["admin", "mail", {}], overview()]]);
    const mail = screen.getByRole("region", { name: "Club mail" });
    expect(within(mail).getAllByRole("button", { name: /About/ }).map((b) => b.getAttribute("aria-expanded"))).toEqual(["false", "false"]);
    expect(within(mail).getByText("Unread")).toBeTruthy();
    expect(within(mail).getByText("Sent")).toBeTruthy();
    fake.results = [{ ...summary("a"), read: true, cc: null, replyTo: "Maya Chen <maya@x.test>", text: "How do I join?\nMaya <script>x</script>", link: "https://mail.x.test/inbox/a" }];
    fireEvent.click(within(mail).getByRole("button", { name: /About a/ }));
    await within(mail).findByRole("link", { name: "Open in Mailflare" });
    expect(within(mail).getByText(/<script>x<\/script>/)).toBeTruthy();
    expect(fake.calls).toEqual([["openMailFn", { mailbox: "info@x.test", id: "a" }]]);
    // Plain text: the markup is shown as words, never run.
    expect(document.querySelector("script")).toBeNull();
    expect(within(mail).getByRole("link", { name: "Open in Mailflare" }).getAttribute("href")).toBe("https://mail.x.test/inbox/a");
    expect(within(mail).getByRole("link", { name: "Open in Mailflare" }).getAttribute("rel")).toBe("noopener noreferrer");
    const box = within(mail).getByLabelText("Reply to Maya Chen <maya@x.test>");
    expect(within(mail).getByRole("button", { name: "Send reply" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(box, { target: { value: "Welcome, Maya." } });
    expect(guard).toHaveBeenLastCalledWith(true, "your reply");
    fake.results = [{ sent: true }, overview(), { ...summary("a"), read: true, cc: null, replyTo: "Maya Chen <maya@x.test>", text: "How do I join?", link: "https://mail.x.test/inbox/a" }];
    fireEvent.click(within(mail).getByRole("button", { name: "Send reply" }));
    await within(mail).findByText("Sent from info@x.test.");
    expect(fake.calls[1]).toEqual(["replyMailFn", { mailbox: "info@x.test", id: "a", text: "Welcome, Maya." }]);
    expect((box as HTMLTextAreaElement).value).toBe("");
  });

  it("searches on submit, and again with the spam choice", async () => {
    renderWithQueries(<MailPanel />, [[["admin", "mail", {}], overview()]]);
    fake.results = [overview([summary("c")])];
    fireEvent.change(screen.getByLabelText("Search this mailbox"), { target: { value: " from:maya " } });
    expect(fake.calls).toEqual([]);
    fireEvent.submit(screen.getByRole("search"));
    await screen.findByRole("button", { name: /About c/ });
    expect(fake.calls).toEqual([["mailOverviewFn", { q: "from:maya" }]]);
    fake.results = [overview([])];
    fireEvent.click(screen.getByLabelText("Show spam"));
    await screen.findByText("No messages match.");
    expect(fake.calls[1]).toEqual(["mailOverviewFn", { q: "from:maya", spam: true }]);
  });

  it("keeps an unsent reply while another message is open, and shows a Reply-To the reply goes to", async () => {
    renderWithQueries(<MailPanel />, [[["admin", "mail", {}], overview([summary("a"), summary("b")])]]);
    const detail = (id: string, replyTo: string) => ({ ...summary(id), read: true, cc: null, replyTo, text: "Hi", link: `https://mail.x.test/inbox/${id}` });
    fake.results = [detail("a", "Maya Chen <maya@x.test>")];
    fireEvent.click(screen.getByRole("button", { name: /About a/ }));
    fireEvent.change(await screen.findByLabelText("Reply to Maya Chen <maya@x.test>"), { target: { value: "Half a thought" } });
    fake.results = [detail("b", "other@elsewhere.test")];
    fireEvent.click(screen.getByRole("button", { name: /About b/ }));
    expect(await screen.findByLabelText("Reply to other@elsewhere.test")).toBeTruthy();
    expect(screen.getByText("Reply-To")).toBeTruthy();
    expect(guard).toHaveBeenLastCalledWith(true, "your reply");
    fake.results = [detail("a", "Maya Chen <maya@x.test>")];
    fireEvent.click(screen.getByRole("button", { name: /About a/ }));
    expect((await screen.findByLabelText<HTMLTextAreaElement>("Reply to Maya Chen <maya@x.test>")).value).toBe("Half a thought");
  });

  it("forgets a sent reply even when the list's refresh takes its message away first", async () => {
    renderWithQueries(<MailPanel />, [[["admin", "mail", {}], overview([summary("a")])]]);
    const detail = { ...summary("a"), read: true, cc: null, replyTo: "Maya Chen <maya@x.test>", text: "Hi", link: "https://mail.x.test/inbox/a" };
    fake.results = [detail];
    fireEvent.click(screen.getByRole("button", { name: /About a/ }));
    fireEvent.change(await screen.findByLabelText("Reply to Maya Chen <maya@x.test>"), { target: { value: "Welcome!" } });
    fake.results = [{ sent: true }, overview([])];
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
    await screen.findByText("No mail here yet.");
    await waitFor(() => expect(guard).toHaveBeenLastCalledWith(false, "your reply"));
  });

  it("says older mail is only in Mailflare when the hidden kinds filled the window", async () => {
    renderWithQueries(<MailPanel />, [[["admin", "mail", {}], { ...overview([]), more: true }]]);
    expect(screen.getByText(/Older mail is only in Mailflare/)).toBeTruthy();
    expect(screen.queryByText("No mail here yet.")).toBeNull();
  });

  it("says what Mailflare's refusal says, with Try again", async () => {
    fake.results = [new Refusal("Mailflare didn’t answer. Try again in a minute.", 502, "MAIL_UNAVAILABLE"), new Refusal("Mailflare didn’t answer. Try again in a minute.", 502, "MAIL_UNAVAILABLE")];
    renderWithQueries(<MailPanel />);
    expect(await screen.findByText("Mailflare didn’t answer. Try again in a minute.")).toBeTruthy();
    fake.results = [overview()];
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("button", { name: /About a/ });
  });
});

describe("Reply by email on the Inbox", () => {
  it("is not there while club mail is off", () => {
    renderWithQueries(<InboxPanel />, [[["admin", "inbox"], [inboxMessage]], [["admin", "counts"], counts([])]]);
    expect(screen.queryByText("Reply by email")).toBeNull();
  });

  it("sends from the chosen mailbox with only her message's id and the words, then shows who replied", async () => {
    renderWithQueries(<InboxPanel />, [[["admin", "inbox"], [inboxMessage]], [["admin", "counts"], counts(["info@x.test", "support@x.test"])]]);
    const row = screen.getByRole("article", { name: "Rosa Diaz" });
    expect(within(row).getByText("Reply by email")).toBeTruthy();
    const box = within(row).getByLabelText("Your reply to rosa@x.test") as HTMLTextAreaElement;
    expect(box.value).toBe("Hi Rosa,\n\n");
    expect(guard).toHaveBeenLastCalledWith(false, "your reply");
    fireEvent.change(box, { target: { value: "Hi Rosa,\n\nYes, let’s talk." } });
    expect(guard).toHaveBeenLastCalledWith(true, "your reply");
    fake.results = [{ sent: true }, [{ ...inboxMessage, replied_at: "2026-12-08T12:00:00.000Z", replied_by: "Nat" }]];
    fireEvent.click(within(row).getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(within(screen.getByRole("article", { name: "Rosa Diaz" })).getByText(/Replied .* by Nat/)).toBeTruthy());
    expect(fake.calls[0]).toEqual(["replyToInboxFn", { id: "m1", text: "Hi Rosa,\n\nYes, let’s talk.", mailbox: "info@x.test" }]);
  });

  it("greets a plain first name, and nothing else", () => {
    expect(greeting("Rosa Diaz")).toBe("Hi Rosa,\n\n");
    expect(greeting("http://spam.test")).toBe("Hi,\n\n");
    expect(greeting("")).toBe("Hi,\n\n");
  });
});
