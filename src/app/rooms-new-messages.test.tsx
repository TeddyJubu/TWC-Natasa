// @vitest-environment jsdom
// /rooms' "New messages" scroll button: reading up in a room, a message arriving says so; pressing the button
// returns to the foot and clears it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { CHANNELS, POLL_MS } from "@/features/rooms/channels";
import type { Room, RoomMessage } from "@/features/rooms/queries";

const rooms = vi.hoisted(() => ({ calls: [] as unknown[], current: null as Room | null }));
vi.mock("@/features/rooms/fns", () => ({
  roomFn: async ({ data }: { data: unknown }) => { rooms.calls.push(["roomFn", data]); return rooms.current; },
  roomsFn: async () => null,
  earlierMessagesFn: async () => null,
  sendMessageFn: async () => null,
  deleteMessageFn: async () => null,
  joinRoomFn: async () => null,
  leaveRoomFn: async () => null,
  setOnlineFn: async () => null,
  heartbeatFn: async () => null,
}));
vi.mock("@/features/lexicon/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/badges/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { RoomChat } from "@/features/rooms/RoomChat";

const message = (id: number, body: string): RoomMessage => ({
  id, body, createdAt: new Date().toISOString(), canDelete: false,
  author: { name: "Yuna Park", line: "Baker", neighborhood: "Astoria", slug: "yuna-park-12" },
});
const room = (messages: RoomMessage[], seen: string): Room => ({
  messages, earlier: false, people: [{ name: "Rosa", online: false, me: true }], more: 0, online: 0, seen,
});
const place = { con: "wq" as const, channel: "general" as const };

beforeEach(() => {
  rooms.calls = [];
  rooms.current = room([message(1, "Anyone up for a walk?")], "s1");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("/rooms New messages button", () => {
  it("appears for a message that arrives while she reads up, and returns her to the foot", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const initial = rooms.current;
    renderWithQueries(<RoomChat place={place} channel={CHANNELS[0]} />, [[["room", "wq", "general"], initial]]);
    expect(await screen.findByText("Anyone up for a walk?")).toBeTruthy();
    await waitFor(() => expect(rooms.calls.length).toBeGreaterThan(0));
    const log = screen.getByRole("log") as HTMLDivElement;
    Object.defineProperty(log, "scrollHeight", { value: 1000, configurable: true });
    Object.defineProperty(log, "clientHeight", { value: 300, configurable: true });
    // She has scrolled up to read earlier messages.
    log.scrollTop = 0;
    fireEvent.scroll(log);

    rooms.current = room([message(1, "Anyone up for a walk?"), message(2, "Fresh message")], "s2");
    await act(() => vi.advanceTimersByTimeAsync(POLL_MS + 100));
    expect(await screen.findByText("Fresh message")).toBeTruthy();
    const button = await screen.findByRole("button", { name: "New messages" });
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByRole("button", { name: "New messages" })).toBeNull());
    expect(log.scrollTop).toBe(1000);
  });
});
