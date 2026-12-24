// @vitest-environment jsdom
// /rooms (docs/agents/lexicon.md "Rooms"): the channels, the dots, the chat, a Private room's door, and the states a
// member, a Guest and someone not approved meet. The server's own rules are src/features/rooms/rooms.test.ts's.
import { readFileSync } from "node:fs";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { paragraph, renderWithQueries } from "@/test/dom";
import { headingSkips } from "@/test/headings";
import { Refusal } from "@/app/refusal";
import { CHANNELS, HEARTBEAT_MS, PHONE_DOTS, POLL_MS } from "@/features/rooms/channels";
import type { Room, RoomMessage, Rooms } from "@/features/rooms/queries";

const server = vi.hoisted(() => ({ calls: [] as [string, unknown][], on: {} as Record<string, (data: never) => unknown> }));
vi.mock("@/features/rooms/fns", async (orig) => {
  const { serverAnswer } = await import("@/test/fake-fns");
  return Object.fromEntries(Object.keys(await orig<object>()).map((name) => [name, async ({ data }: { data: unknown }) => {
    server.calls.push([name, data]);
    await serverAnswer();
    if (!server.on[name]) throw new Error(`no answer for ${name}`);
    return server.on[name](data as never);
  }]));
});
vi.mock("@/features/lexicon/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/badges/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
const { confirm, went } = vi.hoisted(() => ({ confirm: vi.fn(), went: vi.fn() }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useNavigate: () => went }));
vi.mock("@/app/layout/confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/layout/confirm")>()),
  askConfirm: (message: string) => Promise.resolve(confirm(message)),
}));

import { Route } from "@/routes/_authenticated/rooms";

type Search = { con?: string; channel?: string };
const address = { search: {} as Search, seen: [] as Search[], tell: new Set<() => void>() };
vi.spyOn(Route, "useRouteContext").mockReturnValue({ user: { id: "u1", name: "Rosa", email: "u1@x.test" } } as never);
vi.spyOn(Route, "useSearch").mockImplementation((() => React.useSyncExternalStore((f) => { address.tell.add(f); return () => address.tell.delete(f); }, () => address.search)) as never);
vi.spyOn(Route, "useNavigate").mockReturnValue((({ search }: { search: Search }) => { address.search = search; address.seen.push(search); address.tell.forEach((f) => f()); return Promise.resolve(); }) as never);
const Page = Route.options.component as React.ComponentType;

const WQ = { id: "wq", name: "Western Queens" } as const;
const NB = { id: "nb", name: "North Brooklyn" } as const;
const channels = (joined: string[] = []) => CHANNELS.map((c) => ({ ...c, ...("private" in c && { joined: joined.includes(c.id) }) }));
const rooms = (extra: Partial<Rooms> = {}): Rooms => ({ con: WQ, neighborhood: "Astoria", cons: [WQ], channels: channels(), online: false, ...extra });
const message = (id: number, body: string, extra: Partial<RoomMessage> = {}): RoomMessage => ({ id, body, createdAt: new Date().toISOString(), canDelete: false, author: { name: "Yuna Park", line: "Baker", area: "Western Queens", slug: "yuna-park-12" }, ...extra });
const room = (extra: Partial<Room> = {}): Room => ({
  messages: [message(1, "Anyone up for a walk?"), message(2, "<b>Me!</b>", { canDelete: true, author: { name: "Rosa", line: "", area: "Western Queens" } })],
  earlier: false, people: [{ name: "Rosa", online: true, me: true }, { name: "Yuna Park", slug: "yuna-park-12", online: true }, { name: "Cara Diaz", online: false }], more: 0, online: 2, seen: "s1", ...extra,
});
const seed = (viewer: object = { signedIn: true, member: true, admin: false }, own: object = {}): [unknown[], unknown][] => [
  [["viewer"], viewer],
  [["profile", "u1"], { profile: { full_name: "Rosa", status: "approved", catalogue_number: 11, neighborhood: "Astoria" }, hasApplication: true, ...own }],
  [["notifications", "unread"], 0],
];
const called = (fn: string) => server.calls.filter(([name]) => name === fn).map(([, data]) => data);
const pick = (name: RegExp) => fireEvent.click(within(screen.getByRole("group", { name: "Channels" })).getByRole("button", { name }));
const log = () => screen.findByRole("log");

beforeEach(() => {
  server.calls = [];
  server.on = { roomsFn: () => rooms(), roomFn: () => room(), heartbeatFn: () => ({ online: true }) };
  address.search = {}; address.seen = [];
  confirm.mockReset().mockReturnValue(true);
  went.mockReset();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("/rooms", () => {
  it("stays out of search, and names only open channels and real constellations in its address", () => {
    expect((Route.options.head as () => { meta: Record<string, string>[] })().meta).toContainEqual({ name: "robots", content: "noindex" });
    const read = Route.options.validateSearch as (raw: object) => Search;
    expect(read({ con: "wq", channel: "food" })).toEqual({ con: "wq", channel: "food" });
    expect(read({ con: "mars", channel: "moms" })).toEqual({ con: undefined, channel: undefined });
  });

  it("is the page head, the eleven channels, the dots and the chat, with General chat open", async () => {
    const { container } = renderWithQueries(<Page />, seed());
    const chat = await log();
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Who’s here now"]);
    expect(screen.getByText("Rooms · Western Queens")).toBeTruthy();
    expect(screen.getByText("Filled dots are online. Online status is opt-in.")).toBeTruthy();
    expect(headingSkips(container)).toEqual([]);
    const list = within(screen.getByRole("group", { name: "Channels" })).getAllByRole("button");
    expect(list.map((b) => b.textContent)).toEqual(CHANNELS.map((c) => `${c.name}${"private" in c ? "Private" : ""}`));
    expect(list[0].getAttribute("aria-pressed")).toBe("true");
    expect(chat.getAttribute("aria-label")).toBe("Messages in General chat");
    // Words are text, never markup.
    expect(within(chat).getByText("<b>Me!</b>")).toBeTruthy();
    expect(called("roomFn")).toEqual([{ con: "wq", channel: "general", seen: null, from: null }]);
    // One constellation: nothing to choose.
    expect(screen.queryByRole("group", { name: "Constellation" })).toBeNull();
    expect(within(screen.getByRole("navigation", { name: "Members" })).getByRole("link", { name: "Rooms" }).getAttribute("aria-current")).toBe("page");
  });

  it("says who is online in words; only a dot with a page is a button, and only an author with one a link", async () => {
    renderWithQueries(<Page />, seed());
    const here = within(await screen.findByRole("list", { name: "Members in this room" }));
    expect(here.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Yuna Park, online"]);
    expect(here.getByText("Cara Diaz")).toBeTruthy(); // never "offline": why a dot is hollow is hers
    expect(here.getByText("You, online")).toBeTruthy();
    expect(screen.queryByText("No one is showing as online right now.")).toBeNull();
    const chat = within(screen.getByRole("log"));
    expect(chat.getAllByRole("link").map((a) => a.textContent)).toEqual(["Yuna Park"]);
  });

  it("opens a member's card from her dot, and goes to her page when there is no card to show", async () => {
    const card = { key: "catalogue-12", catalogueNumber: 12, slug: "yuna-park-12", name: "Yuna Park", role: "Baker", business: "Park Bread", neighborhood: "Astoria", constellation: "wq", tier: "member", founding: false, ambassador: false, starFull: false, back: { answers: [] } };
    const first = renderWithQueries(<Page />, [...seed(), [["lexicon", "directory"], [card]], [["badges"], {}]]);
    fireEvent.click(await screen.findByRole("button", { name: "Yuna Park, online" }));
    expect(await screen.findByRole("dialog", { name: "Yuna Park" })).toBeTruthy();
    expect(went).not.toHaveBeenCalled();
    first.unmount();
    renderWithQueries(<Page />, [...seed(), [["lexicon", "directory"], []], [["badges"], {}]]);
    fireEvent.click(await screen.findByRole("button", { name: "Yuna Park, online" }));
    await waitFor(() => expect(went).toHaveBeenCalledWith({ to: "/members/$slug", params: { slug: "yuna-park-12" } }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("counts the dots past the field's, with a phone's own number", async () => {
    const people = [{ name: "Rosa", online: false, me: true as const }, ...Array.from({ length: 45 }, (_, i) => ({ name: `Member ${i}`, online: false }))];
    server.on.roomFn = () => room({ people, more: 4, online: 0 });
    renderWithQueries(<Page />, seed());
    await log();
    expect(screen.getByText("and 4 more").getAttribute("data-for")).toBe("wide");
    expect(screen.getByText("and 36 more").getAttribute("data-for")).toBe("phone"); // 46 - PHONE_DOTS + 4
    const css = readFileSync(`${process.cwd()}/src/app/twc-app.css`, "utf8");
    expect(css).toContain(`.air-room li:nth-child(n + ${PHONE_DOTS + 1})`);
  });

  it("goes to another channel, in the address when it is open, and on a narrow screen brings the room into view", async () => {
    server.on.roomFn = ({ channel }: { channel: string }) => room({ messages: [message(1, `in ${channel}`)] });
    const wide = window.matchMedia;
    const came = vi.fn();
    Element.prototype.scrollIntoView = came;
    renderWithQueries(<Page />, seed());
    await screen.findByText("in general");
    pick(/^Food/);
    await screen.findByText("in food");
    expect(address.search).toEqual({ con: undefined, channel: "food" });
    expect(came).not.toHaveBeenCalled();
    window.matchMedia = ((query: string) => ({ ...wide(query), matches: true })) as typeof wide;
    try {
      pick(/^Jobs/);
      await screen.findByText("in jobs");
      expect(address.search.channel).toBe("jobs");
      expect(came).toHaveBeenCalledWith({ block: "start", behavior: "auto" }); // reduced motion: no glide
    } finally { window.matchMedia = wide; }
  });

  // The chat comes after the channels, taller than its placeholder: a footer drawn with the channels was pushed down
  // (0.03 at 834px). It waits for the room, and once drawn it stays while another room loads.
  it("draws the footer once the open room's chat is in, and keeps it while another room loads", async () => {
    let answer: ((r: Room) => void) | undefined;
    server.on.roomFn = () => new Promise<Room>((resolve) => { answer = resolve; });
    const { container } = renderWithQueries(<Page />, seed());
    await screen.findByRole("group", { name: "Channels" });
    await waitFor(() => expect(answer).toBeDefined()); // the room is asked for (slowly on a slow server), not answered
    const frame = container.querySelector(".air")!;
    expect(frame.classList.contains("air-unsettled")).toBe(true);
    await act(async () => answer!(room()));
    await log();
    expect(frame.classList.contains("air-unsettled")).toBe(false);
    pick(/^Food/);
    await waitFor(() => expect(called("roomFn")).toContainEqual({ con: "wq", channel: "food", seen: null, from: null }));
    expect(frame.classList.contains("air-unsettled")).toBe(false);
  });

  it("lets Business open another constellation's rooms", async () => {
    server.on.roomsFn = ({ con }: { con: string | null }) => rooms({ cons: [NB, WQ], con: con === "nb" ? NB : WQ });
    renderWithQueries(<Page />, seed());
    await log();
    fireEvent.click(within(screen.getByRole("group", { name: "Constellation" })).getByRole("button", { name: "North Brooklyn" }));
    await screen.findByText("Rooms · North Brooklyn");
    await waitFor(() => expect(called("roomFn")).toContainEqual({ con: "nb", channel: "general", seen: null, from: null }));
  });
});

describe("the chat", () => {
  it("sends a message, shows it and empties the box; a refusal keeps the draft", async () => {
    server.on.sendMessageFn = ({ body }: { body: string }) => room({ messages: [...room().messages, message(3, body)], seen: "s2" });
    renderWithQueries(<Page />, seed());
    const box = await screen.findByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    expect(box.maxLength).toBe(1000);
    fireEvent.change(box, { target: { value: "Count me in" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await within(screen.getByRole("log")).findByText("Count me in")).toBeTruthy();
    await waitFor(() => expect(box.value).toBe(""));
    expect(called("sendMessageFn")).toEqual([{ con: "wq", channel: "general", body: "Count me in", attempt: expect.stringMatching(/^[0-9a-f]{32}$/) }]);

    server.on.sendMessageFn = () => { throw new Refusal("That’s a lot of messages at once. Please wait a few minutes.", 429, "TOO_MANY"); };
    fireEvent.change(box, { target: { value: "Again" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/a lot of messages at once/)).toBeTruthy();
    expect(box.value).toBe("Again");
  });

  it("keeps what she writes while the last message is on its way", async () => {
    let arrive = (_: Room) => {};
    const answer = new Promise<Room>((r) => { arrive = r; });
    server.on.sendMessageFn = () => answer;
    renderWithQueries(<Page />, seed());
    const box = await screen.findByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Count me in" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(called("sendMessageFn")).toHaveLength(1));
    fireEvent.change(box, { target: { value: "And bring" } });
    arrive(room({ messages: [...room().messages, message(3, "Count me in")], seen: "s2" }));
    expect(await within(screen.getByRole("log")).findByText("Count me in")).toBeTruthy();
    expect(box.value).toBe("And bring");
  });

  it("sends nothing for an empty box", async () => {
    renderWithQueries(<Page />, seed());
    await log();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(called("sendMessageFn")).toEqual([]);
  });

  it("lays earlier messages over the ones she has", async () => {
    server.on.roomFn = () => room({ messages: [message(51, "newest page")], earlier: true });
    server.on.earlierMessagesFn = () => ({ messages: [message(50, "the one before")], earlier: false });
    renderWithQueries(<Page />, seed());
    const more = await screen.findByRole("button", { name: "Earlier messages" });
    more.focus();
    fireEvent.click(more);
    await screen.findByText("the one before");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("log")));
    expect(within(screen.getByRole("log")).getAllByRole("listitem").map((li) => li.querySelector(".air-msg-b")!.textContent)).toEqual(["the one before", "newest page"]);
    expect(screen.queryByRole("button", { name: "Earlier messages" })).toBeNull();
    expect(called("earlierMessagesFn")).toEqual([{ con: "wq", channel: "general", before: 51 }]);
  });

  it("deletes only where the server says she may, after asking", async () => {
    server.on.deleteMessageFn = () => ({ ok: true });
    renderWithQueries(<Page />, seed());
    const bins = within(await log()).getAllByRole("button", { name: "Delete this message" });
    expect(bins).toHaveLength(1);
    confirm.mockReturnValueOnce(false);
    fireEvent.click(bins[0]);
    await act(async () => {});
    expect(called("deleteMessageFn")).toEqual([]);
    fireEvent.click(bins[0]);
    await waitFor(() => expect(screen.queryByText("<b>Me!</b>")).toBeNull());
    expect(called("deleteMessageFn")).toEqual([{ id: 2 }]);
    expect(document.activeElement).toBe(screen.getByRole("log"));
  });

  it("asks for news while the tab is visible, handing over what it has, and draws nothing new for `same`", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // What the server holds; like the real one, it answers `same` to whoever already has it.
    let now = room();
    server.on.roomFn = ({ seen }: { seen: string | null }) => (seen === now.seen ? { same: true } : now);
    renderWithQueries(<Page />, seed());
    await screen.findByText("Anyone up for a walk?");
    await act(() => vi.advanceTimersByTimeAsync(POLL_MS * 2));
    expect(called("roomFn").slice(1)).toContainEqual({ con: "wq", channel: "general", seen: "s1", from: room().messages[0]!.id });
    expect(screen.getByText("Anyone up for a walk?")).toBeTruthy();
    now = room({ messages: [...room().messages, message(3, "Fresh")], seen: "s2" });
    await act(() => vi.advanceTimersByTimeAsync(POLL_MS * 2));
    expect(await screen.findByText("Fresh")).toBeTruthy();
    const asked = called("roomFn").length;
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await act(() => vi.advanceTimersByTimeAsync(POLL_MS * 4));
    expect(called("roomFn")).toHaveLength(asked);
    hidden.mockRestore();
  });

  it("says an empty room is empty, and a failed read can be tried again", async () => {
    server.on.roomFn = () => { throw new Refusal("no", 500, "INTERNAL"); };
    renderWithQueries(<Page />, seed());
    expect(await screen.findByText("We couldn’t load this room right now.")).toBeTruthy();
    server.on.roomFn = () => room({ messages: [], people: [{ name: "Rosa", online: false, me: true }], online: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/Nothing here yet/)).toBeTruthy();
    expect(screen.getByText("No one is showing as online right now.")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Members in this room" })).getByText("You", { selector: ".sr-only" })).toBeTruthy();
  });
});

describe("a private room", () => {
  it("is its name and what joining means until she joins, and never in the address", async () => {
    let joined: string[] = [];
    server.on.roomsFn = () => rooms({ channels: channels(joined) });
    server.on.joinRoomFn = () => { joined = ["moms"]; return { ok: true }; };
    server.on.roomFn = ({ channel }: { channel: string }) => room({ messages: [message(1, `in ${channel}`)] });
    renderWithQueries(<Page />, seed());
    await screen.findByText("in general");
    pick(/^Moms/);
    expect(screen.getByRole("heading", { level: 2, name: "Moms" })).toBeTruthy();
    expect(screen.getByText(/Only women in Western Queens who have joined this room can read it/)).toBeTruthy();
    expect(screen.queryByRole("log")).toBeNull();
    expect(screen.queryByRole("list", { name: "Members in this room" })).toBeNull();
    expect(address.seen).toEqual([]);

    confirm.mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "Join this room" }));
    await act(async () => {});
    expect(called("joinRoomFn")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Join this room" }));
    expect(await screen.findByText("in moms")).toBeTruthy();
    expect(confirm.mock.lastCall![0]).toMatch(/^Join Moms\?/);
    expect(called("roomFn").filter((d) => (d as { channel: string }).channel === "moms")).toHaveLength(1);
  });

  it("closes as she leaves, with nothing of it kept in the browser", async () => {
    server.on.roomsFn = () => rooms({ channels: channels(["moms"]) });
    server.on.leaveRoomFn = () => ({ ok: true });
    server.on.roomFn = ({ channel }: { channel: string }) => room({ messages: [message(1, `in ${channel}`)] });
    const { queryClient } = renderWithQueries(<Page />, seed());
    await screen.findByText("in general");
    pick(/^Moms/);
    await screen.findByText("in moms");
    fireEvent.click(screen.getByRole("button", { name: "Leave this room" }));
    expect(await screen.findByRole("button", { name: "Join this room" })).toBeTruthy();
    expect(called("leaveRoomFn")).toEqual([{ con: "wq", channel: "moms" }]);
    await waitFor(() => expect(queryClient.getQueryData(["room", "wq", "moms"])).toBeUndefined());
    expect(screen.queryByText("in moms")).toBeNull();
  });

  it("shows nothing she had read once the server says she is out of it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.on.roomsFn = () => rooms({ channels: channels(["moms"]) });
    renderWithQueries(<Page />, seed());
    await log();
    pick(/^Moms/);
    await screen.findByText("Anyone up for a walk?");
    server.on.roomFn = () => { throw new Refusal("This room is private. Join it to read it.", 403, "ROOM_PRIVATE"); };
    await act(() => vi.advanceTimersByTimeAsync(POLL_MS + 100));
    expect(await screen.findByText("This room is private. Join it to read it.")).toBeTruthy();
    expect(screen.queryByText("Anyone up for a walk?")).toBeNull();
    const asked = called("roomFn").length;
    await act(() => vi.advanceTimersByTimeAsync(POLL_MS * 3));
    expect(called("roomFn")).toHaveLength(asked);
  });
});

describe("Show me as online", () => {
  it("is off to begin with and sends no heartbeat; on, it does, until she turns it off", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.on.setOnlineFn = ({ on }: { on: boolean }) => ({ online: on });
    renderWithQueries(<Page />, seed());
    const online = await screen.findByRole("switch", { name: "Show me as online" });
    expect(online.getAttribute("aria-checked")).toBe("false");
    await act(() => vi.advanceTimersByTimeAsync(HEARTBEAT_MS + 100));
    expect(called("heartbeatFn")).toEqual([]);
    fireEvent.click(online);
    await waitFor(() => expect(online.getAttribute("aria-checked")).toBe("true"));
    expect(called("setOnlineFn")).toEqual([{ con: "wq", on: true }]);
    await act(() => vi.advanceTimersByTimeAsync(HEARTBEAT_MS + 100));
    const beats = called("heartbeatFn");
    expect(beats.length).toBeGreaterThan(0);
    expect(new Set(beats.map((b) => JSON.stringify(b)))).toEqual(new Set(['{"con":"wq"}'])); // never which channel
    await waitFor(() => expect(online.getAttribute("aria-busy")).toBeNull());
    fireEvent.click(online);
    await waitFor(() => expect(online.getAttribute("aria-checked")).toBe("false"));
    const sent = called("heartbeatFn").length;
    await act(() => vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 2));
    expect(called("heartbeatFn")).toHaveLength(sent);
  });

  it("sends no heartbeat from a hidden tab, and one as soon as it is back", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.on.roomsFn = () => rooms({ online: true });
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    renderWithQueries(<Page />, seed());
    await screen.findByRole("switch", { name: "Show me as online" });
    await act(() => vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 2));
    expect(called("heartbeatFn")).toEqual([]);
    hidden.mockReturnValue(false);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(called("heartbeatFn")).toEqual([{ con: "wq" }]));
    hidden.mockRestore();
  });

  it("turns itself off here when she turned it off in another tab", async () => {
    server.on.roomsFn = () => rooms({ online: true });
    server.on.heartbeatFn = () => ({ online: false });
    renderWithQueries(<Page />, seed());
    const online = await screen.findByRole("switch", { name: "Show me as online" });
    await waitFor(() => expect(online.getAttribute("aria-checked")).toBe("false"));
  });
});

describe("who can't chat yet", () => {
  it("a Guest reads the locked line, and nothing is asked of the server", () => {
    const locked = "Directory and chat rooms come with Member. Become a Member.";
    renderWithQueries(<Page />, seed({ signedIn: true, member: true, admin: false, locked: { directory: locked } }));
    expect(screen.getByText(paragraph(locked))).toBeTruthy();
    expect(screen.getByRole("link", { name: "Become a Member." }).getAttribute("href")).toBe("/membership");
    expect(server.calls).toEqual([]);
  });

  it("opens for an admin with no membership as it does for a member, never asking her to apply", async () => {
    renderWithQueries(<Page />, seed({ signedIn: true, member: false, admin: true, declined: false }, { hasApplication: false }));
    expect(await screen.findByRole("group", { name: "Channels" })).toBeTruthy();
    expect(screen.queryByText(/welcomed in|One step before/i)).toBeNull();
    expect(screen.getByRole("main").querySelector("a[href^='/join']")).toBeNull(); // the page's own words; the footer is every page's
  });

  it("someone not approved yet reads what unlocks it, and someone declined the members' notice", () => {
    renderWithQueries(<Page />, seed({ signedIn: true, member: false, admin: false }, { hasApplication: false }));
    expect(screen.getByText("Unlocks once you’re welcomed in")).toBeTruthy();
    // The locked slot is what she sees, so the footer is drawn; main takes no height of its own (member-pages-layout.test.tsx).
    expect(document.querySelector(".air")!.classList.contains("air-unsettled")).toBe(false);
    expect(screen.getByRole("main").className).not.toMatch(/\bmin-h-/);
    expect(screen.getByRole("link", { name: /Start your application/ }).getAttribute("href")).toBe("/join");
    cleanup();
    renderWithQueries(<Page />, seed({ signedIn: true, member: false, admin: false, declined: true }));
    expect(screen.queryByText("Unlocks once you’re welcomed in")).toBeNull();
    expect(server.calls).toEqual([]);
  });

  it("a member with no neighborhood is sent to choose it, and one outside the five is told so", async () => {
    server.on.roomsFn = () => rooms({ con: null, cons: [], neighborhood: null });
    renderWithQueries(<Page />, seed());
    expect((await screen.findByRole("link", { name: "Choose your neighborhood" })).getAttribute("href")).toBe("/account#where");
    expect(screen.queryByRole("switch")).toBeNull();
    cleanup();
    server.on.roomsFn = () => rooms({ con: null, cons: [], neighborhood: "Yonkers" });
    renderWithQueries(<Page />, seed());
    expect(await screen.findByText(/Yonkers isn’t in one of them yet/)).toBeTruthy();
  });

  it("a Member at another constellation's address reads what opens it, with the way back to hers", async () => {
    address.search = { con: "nb" };
    server.on.roomsFn = () => { throw new Refusal("Chat rooms in other constellations come with Business. Upgrade to Business.", 403, "TIER_LOCKED"); };
    renderWithQueries(<Page />, seed());
    expect((await screen.findByRole("link", { name: "Upgrade to Business." })).getAttribute("href")).toBe("/membership");
    expect(screen.getByRole("link", { name: "Go to your own rooms" }).getAttribute("href")).toBe("/rooms");
  });
});
