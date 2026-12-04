// @vitest-environment jsdom
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";

vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));

import { fake } from "@/test/fake-fns";
import { calEventQuery, calEventsQuery, calEventTypesQuery, calFailed, calNextQuery, memberEventsQuery, useGridEvents } from "./queries";

const clients: QueryClient[] = [];
afterEach(() => { cleanup(); fake.reset(); clients.splice(0).forEach((c) => c.clear()); });
// The app's own client (three retries), with a wait between tries that no test outlasts.
function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 600_000 } } });
  clients.push(client);
  return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
const down = () => Array.from({ length: 8 }, () => new Error("The calendar isn’t responding."));

describe("calFailed", () => {
  it("is true from the first failed try with nothing to show, and never over data already on screen", () => {
    expect(calFailed({ isError: false, failureCount: 0 })).toBe(false);
    expect(calFailed({ isError: false, failureCount: 1 })).toBe(true);
    expect(calFailed({ isError: true, failureCount: 4 })).toBe(true);
    expect(calFailed({ isError: false, failureCount: 1, data: { events: [] } })).toBe(false);
    expect(calFailed({ isError: true, failureCount: 4, data: { events: [] } })).toBe(true);
  });

  it.each([
    ["the events list (/events calendar, /embed/events)", () => calEventsQuery({ tab: "upcoming" })],
    ["an event page", () => calEventQuery("supper")],
    ["the appointments (/book)", () => calEventTypesQuery()],
  ])("%s: the first failure shows while the query is still retrying", async (_name, options) => {
    fake.results = down();
    const { result } = renderHook(() => useQuery(options() as ReturnType<typeof calEventTypesQuery>), { wrapper: wrapper() });
    await waitFor(() => expect(calFailed(result.current)).toBe(true));
    expect([result.current.isError, result.current.isPending, result.current.failureCount]).toEqual([false, true, 1]);
    expect(result.current.fetchStatus).not.toBe("idle");
  });

  it("a later try that gets through replaces the failure", async () => {
    fake.results = [new Error("The calendar isn’t responding."), []];
    const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 300 } } });
    clients.push(client);
    const { result } = renderHook(() => useQuery(calEventTypesQuery()), {
      wrapper: ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    await waitFor(() => expect(calFailed(result.current)).toBe(true));
    await waitFor(() => expect(result.current.data).toEqual([]));
    expect(calFailed(result.current)).toBe(false);
  });

  it("an event that isn't there is an error at once, with no retry behind it", async () => {
    fake.results = [new Error("That event wasn’t found.")];
    const { result } = renderHook(() => useQuery(calEventQuery("gone")), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.fetchStatus).toBe("idle");
    expect(fake.calls).toHaveLength(1);
  });
});

describe("useGridEvents", () => {
  it("reports the month's own failure from its first failed try", async () => {
    fake.results = down();
    const { result } = renderHook(() => useGridEvents("2026-12", {}), { wrapper: wrapper() });
    expect(result.current.isError).toBe(false);
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.isPending).toBe(true); // still trying
  });
});

describe("calNextQuery", () => {
  it("tries once: a month view waiting on it opens on this month instead of sitting through retries", async () => {
    expect(calNextQuery().retry).toBe(false);
    expect(calNextQuery("biz", memberEventsQuery).queryKey).toEqual(["cal", "member-events", { tab: "upcoming", take: 1, business: "biz" }]);
    fake.results = down();
    const { result } = renderHook(() => useQuery(calNextQuery()), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(fake.calls).toHaveLength(1);
  });
});
