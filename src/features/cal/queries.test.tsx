// @vitest-environment jsdom
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";

vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));

import { fake } from "@/test/fake-fns";
import {
  calEventQuery, calEventsQuery, calEventTypeQuery, calEventTypesQuery, calNextQuery, calProgramQuery, calSlotsQuery, memberEventRsvpQuery, memberEventsQuery, useGridEvents,
} from "./queries";

const clients: QueryClient[] = [];
afterEach(() => { cleanup(); fake.reset(); clients.splice(0).forEach((c) => c.clear()); });
// The app's own client, with its default of three retries: only the queries' own options stop them here.
function wrapper() {
  const client = new QueryClient();
  clients.push(client);
  return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
const down = () => Array.from({ length: 8 }, () => new Error("The calendar isn’t responding."));

describe("a page's Cal reads, when Cal isn't answering", () => {
  it.each([
    ["the events list (/events calendar, /embed/events)", () => calEventsQuery({ tab: "upcoming" })],
    ["the members' list (/calendar)", () => memberEventsQuery({ tab: "upcoming" })],
    ["the next event (where a month view opens)", () => calNextQuery()],
    ["an event page", () => calEventQuery("supper")],
    ["the appointments (/book)", () => calEventTypesQuery()],
    ["one appointment (/book/<type>)", () => calEventTypeQuery("intro")],
    ["its open times", () => calSlotsQuery({ eventTypeId: 1, start: "2026-12-01", end: "2026-12-31", timeZone: "America/New_York" })],
    ["a member's own RSVP on an event page", () => memberEventRsvpQuery("e1")],
  ])("%s: the first failure is the error, with no silent retry behind a skeleton", async (_name, options) => {
    fake.results = down();
    const { result } = renderHook(() => useQuery(options() as ReturnType<typeof calEventTypesQuery>), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect([result.current.fetchStatus, result.current.failureCount, fake.calls.length]).toEqual(["idle", 1, 1]);
  });

  it("a route loader's read fails at once too, instead of holding the page through retries", async () => {
    fake.results = down();
    const client = new QueryClient();
    clients.push(client);
    await expect(client.ensureQueryData(calEventQuery("supper"))).rejects.toThrow("isn’t responding");
    expect(fake.calls).toHaveLength(1);
  });

  it("\"Try again\" asks afresh at once", async () => {
    fake.results = [new Error("The calendar isn’t responding."), []];
    const { result } = renderHook(() => useQuery(calEventTypesQuery()), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isError).toBe(true));
    void result.current.refetch();
    await waitFor(() => expect(result.current.data).toEqual([]));
    expect(fake.calls).toHaveLength(2);
  });
});

describe("calProgramQuery", () => {
  it("the home page's program, which has no banner, still retries: a passing failure mends itself", async () => {
    expect(calProgramQuery().queryKey).toEqual(["cal", "events", { tab: "upcoming", take: 5 }]);
    const list = { events: [], total: 0, categories: [], host: null };
    fake.results = [new Error("The calendar isn’t responding."), list];
    const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 10 } } });
    clients.push(client);
    const { result } = renderHook(() => useQuery(calProgramQuery()), {
      wrapper: ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    await waitFor(() => expect(result.current.data).toEqual(list));
    expect(fake.calls).toHaveLength(2);
  });
});

describe("useGridEvents", () => {
  it("reports the month's own failure at its first failed try", async () => {
    fake.results = down();
    const { result } = renderHook(() => useGridEvents("2026-12", {}), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(fake.calls).toHaveLength(3); // the month and its two neighbours, once each
  });
});

describe("calNextQuery", () => {
  it("is the first of the upcoming list, for whoever is looking", () => {
    expect(calNextQuery().queryKey).toEqual(["cal", "events", { tab: "upcoming", take: 1 }]);
    expect(calNextQuery("biz", memberEventsQuery).queryKey).toEqual(["cal", "member-events", { tab: "upcoming", take: 1, business: "biz" }]);
  });
});
