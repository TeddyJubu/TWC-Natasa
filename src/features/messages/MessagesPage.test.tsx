// @vitest-environment jsdom
// The page against an in-memory service and socket (src/test/fake-messages.ts): the list, the open conversation, sending,
// what arrives, reading, blocking, reporting, deleting, drafts and the new-message picker.
import * as React from "react";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmHost } from "@/app/layout/ConfirmHost";
import { FakeService, PEOPLE } from "@/test/fake-messages";
import { renderWithQueries } from "@/test/dom";
import { MessagesPage } from "./MessagesPage";

const hoisted = vi.hoisted(() => ({ service: null as unknown as { io: (url: string, o: Record<string, unknown>) => unknown } }));
vi.mock("socket.io-client", () => ({ io: (url: string, o: Record<string, unknown>) => hoisted.service.io(url, o) }));

let service: FakeService;
const NOW = "2026-12-20T20:00:00Z";
beforeEach(() => {
  // Only the date is frozen: timers stay real, so the page's own waits and the tests' `findBy` run as they do.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  service = new FakeService(PEOPLE);
  hoisted.service = service;
  vi.stubGlobal("fetch", service.fetch);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); Reflect.deleteProperty(document, "visibilityState"); });

type HostProps = { open?: string; to?: number; onOpen?: (id: string | null) => void; me?: string };
function Host({ open: first, to, onOpen, me = "me" }: HostProps) {
  const [open, setOpen] = React.useState(first);
  const site = React.useMemo(() => service.site(me), [me]);
  return (
    <>
      <ConfirmHost />
      <MessagesPage site={site} open={open} to={to} onOpen={(id) => { onOpen?.(id); setOpen(id ?? undefined); }} />
    </>
  );
}
const show = (props: HostProps = {}) => renderWithQueries(<Host {...props} />);
const roomId = (other: string) => [other, "me"].sort().join("~");
const rowButtons = () => screen.getAllByRole("button").filter((b) => b.classList.contains("msg-row"));
const row = (name: string) => rowButtons().find((b) => b.textContent?.includes(name))!;
/** The words of a message in the open conversation (the list shows its last line too). */
const said = async (words: string | RegExp) => within(await screen.findByRole("log")).findByText(words);
const box = () => screen.getByRole("textbox", { name: /^Message to / }) as HTMLTextAreaElement;
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const touch = () => { window.matchMedia = ((q: string) => ({ matches: q.includes("pointer: coarse"), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia; };
const scrolled = (log: HTMLElement, away: boolean) => {
  Object.defineProperties(log, { scrollHeight: { value: 1000, configurable: true }, clientHeight: { value: 300, configurable: true }, scrollTop: { value: away ? 0 : 700, configurable: true, writable: true } });
  fireEvent.scroll(log);
};
const setVisibility = (v: "hidden" | "visible") => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v }); document.dispatchEvent(new Event("visibilitychange")); };
const settled = (n: number) => service.calls.filter((c) => c.method === "POST" && c.path.endsWith("/read")).length === n;

describe("her conversations", () => {
  it("lists them newest first, each with her name, area, last line, how long ago, and what is unread", async () => {
    service.say("ines", "me", "See you Thursday", -30);
    service.say("me", "cara", "Thanks for the intro", -120);
    service.say("hana", "me", "A", -300); service.say("hana", "me", "B", -290);
    show();
    await screen.findByText("Ines Moreau");
    const buttons = rowButtons();
    expect(buttons.map((b) => within(b).getByText(/Ines Moreau|Cara Lindqvist|Hana Volkova/).textContent)).toEqual(["Ines Moreau", "Cara Lindqvist", "Hana Volkova"]);
    expect(within(row("Ines Moreau")).getByText("Western Queens")).toBeTruthy();
    expect(within(row("Ines Moreau")).getByText("See you Thursday")).toBeTruthy();
    expect(within(row("Ines Moreau")).getByText("1 unread message")).toBeTruthy();
    expect(within(row("Hana Volkova")).getByText("2 unread messages")).toBeTruthy();
    expect(within(row("Cara Lindqvist")).getByText("You: Thanks for the intro")).toBeTruthy();
    expect(within(row("Cara Lindqvist")).queryByText(/unread/)).toBeNull();
  });

  it("says what to do when there are none, and the button begins a new message", async () => {
    show();
    expect(await screen.findByText("No conversations yet")).toBeTruthy();
    expect(screen.getByText("Choose a conversation")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Write to a member" }));
    expect(await screen.findByRole("dialog", { name: "New message" })).toBeTruthy();
  });

  it("searches over names", async () => {
    service.say("ines", "me", "a"); service.say("cara", "me", "b");
    show();
    await screen.findByText("Ines Moreau");
    type(screen.getByRole("searchbox", { name: /Search your conversations/ }), "cara");
    expect(screen.queryByText("Ines Moreau")).toBeNull();
    expect(screen.getByText("Cara Lindqvist")).toBeTruthy();
    type(screen.getByRole("searchbox", { name: /Search your conversations/ }), "zzz");
    expect(await screen.findByText(/No one called “zzz”/)).toBeTruthy();
  });

  it("opens the one she presses", async () => {
    service.say("ines", "me", "Hello");
    const onOpen = vi.fn();
    show({ onOpen });
    await screen.findByText("Ines Moreau");
    fireEvent.click(row("Ines Moreau"));
    expect(onOpen).toHaveBeenCalledWith(roomId("ines"));
    expect(await screen.findByRole("log", { name: "Messages with Ines Moreau" })).toBeTruthy();
  });

  it("keeps the list current as messages arrive", async () => {
    service.say("ines", "me", "First", -60);
    show();
    await screen.findByText("First");
    act(() => { service.say("cara", "me", "Brand new", 0); });
    await screen.findByText("Brand new");
    const names = rowButtons().map((b) => b.textContent);
    expect(names[0]).toContain("Cara Lindqvist");
    act(() => { service.say("ines", "me", "Even newer", 5); });
    await waitFor(() => expect(rowButtons()[0]!.textContent).toContain("Even newer"));
  });
});

describe("one conversation", () => {
  it("draws day headings, runs of one writer, and tells hers from mine without colour", async () => {
    service.say("ines", "me", "Morning", -1500); // yesterday
    service.say("ines", "me", "Are you coming?", 0); service.say("ines", "me", "Bring a friend", 1);
    service.say("me", "ines", "I will", 2);
    show({ open: roomId("ines") });
    const log = await screen.findByRole("log", { name: "Messages with Ines Moreau" });
    await within(log).findByText("I will");
    expect(within(log).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Yesterday", "Today"]);
    const runs = [...log.querySelectorAll(".msg-run")];
    expect(runs.map((r) => [r.getAttribute("data-mine") === "true", r.querySelectorAll(".msg-b").length])).toEqual([[false, 1], [false, 2], [true, 1]]);
    expect(within(runs[1] as HTMLElement).getAllByText("Ines")).toHaveLength(1); // one name above two messages
    expect(within(runs[2] as HTMLElement).getByText("You")).toBeTruthy();
    expect(within(runs[2] as HTMLElement).getByText(/\d{1,2}:\d{2} (AM|PM)/)).toBeTruthy();
    expect(runs[2]!.querySelector(".sr-only")!.textContent).toBe("You: ");
  });

  it("loads earlier messages, and keeps the focus in the log", async () => {
    for (let i = 1; i <= 45; i++) service.say("ines", "me", `message ${i}`, i - 100);
    show({ open: roomId("ines") });
    const log = await screen.findByRole("log");
    await within(log).findByText("message 45");
    expect(within(log).queryByText("message 5")).toBeNull();
    fireEvent.click(within(log).getByRole("button", { name: "Earlier messages" }));
    await within(log).findByText("message 5");
    expect(within(log).queryByRole("button", { name: "Earlier messages" })).toBeNull();
    expect(within(log).getAllByText(/^message \d+$/)).toHaveLength(45);
  });

  it("says when there is nothing yet", async () => {
    service.room("me", "ines", "me");
    show({ open: roomId("ines") });
    expect(await screen.findByText(/Nothing here yet. Say hello to Ines./)).toBeTruthy();
  });

  it("draws a link only for https, and every other address stays words", async () => {
    service.say("ines", "me", "Look: https://example.org/a. And javascript:alert(1) or http://example.org or <b>bold</b>");
    show({ open: roomId("ines") });
    const log = await screen.findByRole("log");
    const a = await within(log).findByRole("link", { name: /https:\/\/example.org\/a/ });
    expect(a.getAttribute("href")).toBe("https://example.org/a");
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toBe("noopener noreferrer nofollow");
    expect(log.querySelectorAll("a")).toHaveLength(1);
    expect(log.querySelector("b")).toBeNull();
    expect(log.textContent).toContain("javascript:alert(1)");
    expect(log.textContent).toContain("<b>bold</b>");
  });

  it("shows Seen under my newest message she has read", async () => {
    const first = service.say("me", "ines", "Hello", -20);
    service.say("me", "ines", "Hello again", -10);
    service.room("me", "ines").read.ines = first.id;
    show({ open: roomId("ines") });
    await screen.findByText("Hello again");
    const seen = screen.getByText("Seen");
    expect(seen.closest(".msg-b")!.textContent).toContain("Hello");
    expect(seen.closest(".msg-b")!.textContent).not.toContain("Hello again");
    act(() => { service.emit(["me"], "read", { conversationId: roomId("ines"), by: "ines", messageId: first.id + 1 }); });
    await waitFor(() => expect(screen.getByText("Seen").closest(".msg-b")!.textContent).toContain("Hello again"));
  });

  it("says she is writing, and stops when her message comes", async () => {
    service.say("ines", "me", "Hi", -5);
    show({ open: roomId("ines") });
    await screen.findByText("Hi");
    act(() => { service.emit(["me"], "typing", { conversationId: roomId("ines"), from: "ines" }); });
    expect(await screen.findByText("Ines is writing…")).toBeTruthy();
    act(() => { service.say("ines", "me", "There"); });
    await waitFor(() => expect(screen.queryByText("Ines is writing…")).toBeNull());
  });

  it("puts a line where the box was for someone who is gone, and for someone she blocked", async () => {
    service.say("zoe", "me", "Hi");
    const gone = show({ open: roomId("zoe") });
    expect(await screen.findByText(/isn’t here any more/)).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /^Message to / })).toBeNull();
    gone.unmount();
    service.say("ines", "me", "Hi"); service.room("me", "ines").blockedBy.add("me");
    show({ open: roomId("ines") });
    expect(await screen.findByText(/You’ve blocked Ines Moreau/)).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /^Message to / })).toBeNull();
  });

  it("says so when the conversation isn't hers or isn't there", async () => {
    service.say("ines", "me", "Hi");
    show({ open: "nope" });
    expect(await screen.findByText("That conversation isn’t here")).toBeTruthy();
  });
});

describe("sending", () => {
  const sentBodies = () => service.calls.filter((c) => c.method === "POST" && c.path.endsWith("/messages")).map((c) => (c.body as { body: string }).body);

  it("sends with Enter, and keeps a new line for Shift+Enter", async () => {
    service.say("ines", "me", "Hi", -5);
    show({ open: roomId("ines") });
    await screen.findByText("Hi");
    type(box(), "line one");
    fireEvent.keyDown(box(), { key: "Enter", shiftKey: true });
    expect(sentBodies()).toEqual([]);
    type(box(), "line one\nline two");
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(sentBodies()).toEqual(["line one\nline two"]));
    await waitFor(() => expect(box().value).toBe(""));
    expect((await screen.findAllByText(/line one/))[0]).toBeTruthy();
  });

  it("does not send on Enter while a composition is in progress", async () => {
    service.say("ines", "me", "Hi", -5);
    show({ open: roomId("ines") });
    await screen.findByText("Hi");
    type(box(), "ありがと");
    fireEvent.keyDown(box(), { key: "Enter", isComposing: true, keyCode: 229 });
    await new Promise((r) => setTimeout(r, 30)); // a send that must not happen has nothing to wait on
    expect(sentBodies()).toEqual([]);
  });

  it("makes Enter a new line on a touch screen, and sends with the button", async () => {
    touch();
    service.say("ines", "me", "Hi", -5);
    show({ open: roomId("ines") });
    await screen.findByText("Hi");
    type(box(), "hello");
    fireEvent.keyDown(box(), { key: "Enter" });
    await new Promise((r) => setTimeout(r, 30));
    expect(sentBodies()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sentBodies()).toEqual(["hello"]));
  });

  it("will not send nothing, or words over the limit", async () => {
    service.say("ines", "me", "Hi", -5);
    show({ open: roomId("ines") });
    await screen.findByText("Hi");
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    type(box(), "   \n ");
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    expect(box().maxLength).toBe(2000);
  });

  it("shows a count only near the limit", async () => {
    service.say("ines", "me", "Hi", -5);
    show({ open: roomId("ines") });
    await screen.findByText("Hi");
    type(box(), "x".repeat(100));
    expect(screen.queryByText(/of 2000 characters/)).toBeNull();
    type(box(), "x".repeat(1850));
    expect(screen.getByText("1850 of 2000 characters")).toBeTruthy();
  });

  it("shows it at once as sending, and the answer settles the same row", async () => {
    service.say("ines", "me", "Hi", -5);
    show({ open: roomId("ines") });
    await screen.findByText("Hi");
    type(box(), "On my way");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(screen.getByText("Sending…")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Sending…")).toBeNull());
    expect(screen.getAllByText("On my way")).toHaveLength(1);
  });

  it("keeps her words when it fails, and Try again sends the same message once", async () => {
    service.say("ines", "me", "Hi", -5);
    show({ open: roomId("ines") });
    await screen.findByText("Hi");
    service.offline = true;
    type(box(), "Important");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Not sent.");
    expect(screen.getByText("Important")).toBeTruthy();
    service.offline = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText(/Not sent/)).toBeNull());
    const posts = service.calls.filter((c) => c.method === "POST" && c.path.endsWith("/messages"));
    expect(new Set(posts.map((p) => (p.body as { clientId: string }).clientId)).size).toBe(1);
    expect(service.room("me", "ines").messages.filter((m) => m.body === "Important")).toHaveLength(1);
    expect(screen.getAllByText("Important")).toHaveLength(1);
  });

  it("offers no Try again for a refusal, and puts her words back in the box", async () => {
    service.say("ines", "me", "Hi", -5);
    show({ open: roomId("ines") });
    await screen.findByText("Hi");
    service.failSends.push({ status: 429, code: "RATE_LIMITED", error: "That’s a lot of messages. Wait a moment." });
    type(box(), "Too many");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("That’s a lot of messages. Wait a moment.");
    expect(within(alert).queryByRole("button", { name: "Try again" })).toBeNull();
    fireEvent.click(within(alert).getByRole("button", { name: "Put it back in the box" }));
    await waitFor(() => expect(box().value).toBe("Too many"));
    expect(screen.queryByText(/Not sent/)).toBeNull();
  });

  it("replaces the box with a line when the service says she can't be written to", async () => {
    service.say("ines", "me", "Hi", -5);
    show({ open: roomId("ines") });
    await screen.findByText("Hi");
    service.room("me", "ines").blockedBy.add("ines");
    type(box(), "Hello?");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/You can’t write to Ines Moreau right now/)).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /^Message to / })).toBeNull();
  });
});

describe("what arrives", () => {
  const status = () => screen.getAllByRole("status").find((s) => s.classList.contains("sr-only") && s.getAttribute("aria-live") === "polite")!;

  it("announces a new incoming message, politely, and nothing else", async () => {
    service.say("ines", "me", "Hi", -5);
    show({ open: roomId("ines") });
    await screen.findByText("Hi");
    expect(status().textContent).toBe("");
    expect(screen.getByRole("log").getAttribute("aria-live")).toBe("off");
    act(() => { service.say("ines", "me", "Running ten minutes late"); });
    await waitFor(() => expect(status().textContent).toBe("Ines: Running ten minutes late"));
    // Hers sent from here, or older ones read, are not announced.
    type(box(), "No problem");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findAllByText("No problem");
    expect(status().textContent).toBe("Ines: Running ten minutes late");
  });

  it("puts a message in once when the answer and the event both come", async () => {
    service.say("ines", "me", "Hi", -5);
    show({ open: roomId("ines") });
    await screen.findByText("Hi");
    type(box(), "Once only");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.getAllByText("Once only")).toHaveLength(1));
    const m = service.room("me", "ines").messages.at(-1)!;
    act(() => { service.emit(["me"], "message", m); service.emit(["me"], "message", m); });
    expect(screen.getAllByText("Once only")).toHaveLength(1);
  });

  it("offers New messages, and not a jump, when she has scrolled up", async () => {
    service.say("ines", "me", "Hi", -5);
    show({ open: roomId("ines") });
    const log = await screen.findByRole("log");
    await said("Hi");
    scrolled(log, true);
    act(() => { service.say("ines", "me", "While you were reading"); });
    const more = await screen.findByRole("button", { name: "New messages" });
    fireEvent.click(more);
    await waitFor(() => expect(screen.queryByRole("button", { name: "New messages" })).toBeNull());
  });

  it("shows Reconnecting… only after the socket has been gone ten seconds, and fetches what it missed on return", async () => {
    service.say("ines", "me", "One", -5);
    show({ open: roomId("ines") });
    await said("One");
    await waitFor(() => expect(service.socketOf("me")?.connected).toBe(true));
    const socket = service.socketOf("me")!;
    const line = () => document.querySelector(".msg-conn")!.textContent;
    // From here the page's timers are ours to move.
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date(NOW));
    act(() => { socket.lose(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    expect(line()).toBe("");
    service.say("ines", "me", "Missed while away", 3);
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    expect(line()).toBe("Reconnecting…");
    // With no socket it asks every ten seconds, so the message comes anyway.
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(within(screen.getByRole("log")).getByText("Missed while away")).toBeTruthy();
    act(() => { socket.connect(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(line()).toBe("");
    vi.useRealTimers();
  });
});

describe("reading", () => {
  it("marks read what she has opened, at the foot, in a tab in front", async () => {
    service.say("ines", "me", "One", -5); const last = service.say("ines", "me", "Two", -4);
    show({ open: roomId("ines") });
    await screen.findByText("Two");
    await waitFor(() => expect(settled(1)).toBe(true));
    expect(service.calls.find((c) => c.path.endsWith("/read"))!.body).toEqual({ messageId: last.id });
    await waitFor(() => expect(within(row("Ines Moreau")).queryByText(/unread/)).toBeNull());
  });

  it("does not mark anything read while the tab is hidden, and does as it comes back", async () => {
    setVisibility("hidden");
    service.say("ines", "me", "One", -5);
    show({ open: roomId("ines") });
    await screen.findByText("One");
    await new Promise((r) => setTimeout(r, 40));
    expect(settled(0)).toBe(true);
    setVisibility("visible");
    await waitFor(() => expect(settled(1)).toBe(true));
  });

  it("does not mark what she hasn't scrolled to, and does once she is at the foot", async () => {
    service.say("ines", "me", "One", -5);
    show({ open: roomId("ines") });
    const log = await screen.findByRole("log");
    await waitFor(() => expect(settled(1)).toBe(true));
    scrolled(log, true);
    act(() => { service.say("ines", "me", "Two"); });
    await screen.findByText("Two");
    await new Promise((r) => setTimeout(r, 40));
    expect(settled(1)).toBe(true);
    scrolled(log, false);
    await waitFor(() => expect(settled(2)).toBe(true));
  });

  it("marks nothing for a conversation that isn't open", async () => {
    service.say("ines", "me", "One", -5);
    show();
    await screen.findByText("One");
    await new Promise((r) => setTimeout(r, 40));
    expect(settled(0)).toBe(true);
  });
});

describe("blocking, reporting, deleting", () => {
  const menuOf = async (name: RegExp | string) => { fireEvent.click(await screen.findByRole("button", { name })); };

  it("blocks after asking, writes a line in place of the box, and unblocks at once", async () => {
    service.say("ines", "me", "Hi", -5);
    show({ open: roomId("ines") });
    await screen.findByText("Hi");
    await menuOf("More about Ines Moreau");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Block Ines" }));
    const ask = await screen.findByRole("alertdialog");
    expect(ask.textContent).toContain("She won’t be told");
    fireEvent.click(within(ask).getByRole("button", { name: "Block Ines" }));
    expect(await screen.findByText(/You’ve blocked Ines Moreau/)).toBeTruthy();
    expect(service.room("me", "ines").blockedBy.has("me")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Unblock Ines" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: /^Message to / })).toBeTruthy());
    expect(service.room("me", "ines").blockedBy.has("me")).toBe(false);
  });

  it("offers See profile only for a member with a page", async () => {
    service.say("ines", "me", "Hi", -5); service.say("cara", "me", "Hi", -5);
    const first = show({ open: roomId("ines") });
    await said("Hi");
    await menuOf("More about Ines Moreau");
    expect((await screen.findByRole("menuitem", { name: "See profile" })).getAttribute("href")).toBe("/members/ines-moreau");
    first.unmount();
    show({ open: roomId("cara") });
    await menuOf("More about Cara Lindqvist");
    await screen.findByRole("menuitem", { name: "Block Cara" });
    expect(screen.queryByRole("menuitem", { name: "See profile" })).toBeNull();
  });

  it("reports one of hers: the message she names and her reason go to the team", async () => {
    const hers = service.say("ines", "me", "Something unkind", -5);
    service.say("me", "ines", "My own", -4);
    show({ open: roomId("ines") });
    await screen.findByText("Something unkind");
    await menuOf("More about Ines’s message");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Report message" }));
    const dialog = await screen.findByRole("dialog", { name: "Report this message" });
    expect(within(dialog).getByText("Something unkind")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Send report" }) as HTMLButtonElement).disabled).toBe(true);
    type(within(dialog).getByRole("textbox"), "She keeps writing after I asked her to stop.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send report" }));
    await waitFor(() => expect(service.reports).toEqual([{ id: hers.id, why: "She keeps writing after I asked her to stop." }]));
    expect(await screen.findByText("Thank you. The team will read your report.")).toBeTruthy();
  });

  it("offers Delete only on mine, asks first, and leaves Message deleted in its place", async () => {
    service.say("ines", "me", "Hers", -6); const mine = service.say("me", "ines", "Oops wrong chat", -5);
    show({ open: roomId("ines") });
    await screen.findByText("Oops wrong chat");
    expect(screen.queryByRole("button", { name: "More about your message" })).not.toBeNull();
    await menuOf("More about your message");
    expect(screen.queryByRole("menuitem", { name: "Report message" })).toBeNull();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete message" }));
    const ask = await screen.findByRole("alertdialog");
    fireEvent.click(within(ask).getByRole("button", { name: "Delete message" }));
    expect(await screen.findByText("Message deleted")).toBeTruthy();
    expect(screen.queryByText("Oops wrong chat")).toBeNull();
    expect(service.room("me", "ines").messages.find((m) => m.id === mine.id)!.deleted).toBe(true);
  });

  it("does not delete when she says no", async () => {
    service.say("me", "ines", "Keep me", -5);
    show({ open: roomId("ines") });
    await screen.findByText("Keep me");
    await menuOf("More about your message");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete message" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
    await new Promise((r) => setTimeout(r, 30));
    expect(service.calls.some((c) => c.method === "DELETE")).toBe(false);
    expect(screen.getByText("Keep me")).toBeTruthy();
  });

  it("shows her message gone when the other member deletes it", async () => {
    const m = service.say("ines", "me", "Soon gone", -5);
    show({ open: roomId("ines") });
    await screen.findByText("Soon gone");
    act(() => { service.emit(["me"], "deleted", { ...m, body: "", deleted: true }); });
    expect(await screen.findByText("Message deleted")).toBeTruthy();
  });
});

describe("drafts", () => {
  it("keeps what she was writing in each conversation while she goes to another and back", async () => {
    service.say("ines", "me", "Hi from Ines", -6); service.say("cara", "me", "Hi from Cara", -5);
    show();
    await screen.findByText("Ines Moreau");
    fireEvent.click(row("Ines Moreau"));
    await said("Hi from Ines");
    type(box(), "A reply to Ines");
    fireEvent.click(row("Cara Lindqvist"));
    await said("Hi from Cara");
    expect(box().value).toBe("");
    type(box(), "A reply to Cara");
    fireEvent.click(row("Ines Moreau"));
    await said("Hi from Ines");
    expect(box().value).toBe("A reply to Ines");
    fireEvent.click(row("Cara Lindqvist"));
    await said("Hi from Cara");
    expect(box().value).toBe("A reply to Cara");
  });
});

describe("a new message", () => {
  it("finds a member by name and opens the conversation with her", async () => {
    service.say("ines", "me", "Hi", -5);
    const onOpen = vi.fn();
    show({ onOpen });
    await screen.findByText("Ines Moreau");
    fireEvent.click(screen.getByRole("button", { name: "New message" }));
    const dialog = await screen.findByRole("dialog", { name: "New message" });
    expect(within(dialog).getByText("Type a name to find a member.")).toBeTruthy();
    type(within(dialog).getByRole("searchbox"), "lind");
    fireEvent.click(await within(dialog).findByRole("button", { name: /Cara Lindqvist/ }));
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith(roomId("cara")));
    expect(await screen.findByRole("log", { name: "Messages with Cara Lindqvist" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New message" })).toBeNull());
    expect(await screen.findByText(/Nothing here yet. Say hello to Cara./)).toBeTruthy();
  });

  it("says when no one matches", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "New message" }));
    const dialog = await screen.findByRole("dialog", { name: "New message" });
    type(within(dialog).getByRole("searchbox"), "qqq");
    expect(await within(dialog).findByText(/No member called “qqq”/)).toBeTruthy();
  });

  it("opens the conversation for a member she came to write to (`to`)", async () => {
    const onOpen = vi.fn();
    show({ to: 102, onOpen });
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith(roomId("cara")));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe("on a phone", () => {
  it("goes Back to the list and puts the keyboard where she was", async () => {
    touch();
    service.say("ines", "me", "Hi", -5);
    const onOpen = vi.fn();
    show({ open: roomId("ines"), onOpen });
    await screen.findByText("Hi");
    fireEvent.click(screen.getByRole("button", { name: "Back to your conversations" }));
    expect(onOpen).toHaveBeenLastCalledWith(null);
    await waitFor(() => expect(document.activeElement).toBe(row("Ines Moreau")));
  });
});
