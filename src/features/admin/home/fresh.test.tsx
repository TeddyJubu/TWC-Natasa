// @vitest-environment jsdom
// Home's figures are one read. A change made on another admin page marks it stale, so Home never shows what it was before.
import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDeleteAutomation } from "@/features/automations/queries";
import { useCreateAdminForm, useDeleteAdminForm } from "@/features/forms/queries";
import { usePickHighlight } from "@/features/highlights/queries";
import { useDisconnectGmail } from "@/features/mail/queries";
import { useSetWeeklyQuestion } from "@/features/weekly/queries";
import { fake } from "@/test/fake-fns";
import { refreshPhotos } from "../member-photos";
import { adminHomeQuery } from "../queries";

vi.mock("@/features/automations/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/forms/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/highlights/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/mail/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/weekly/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));

const seeded = () => {
  const qc = new QueryClient();
  qc.setQueryData(adminHomeQuery.queryKey, {} as never);
  return { qc, stale: () => qc.getQueryState(adminHomeQuery.queryKey)!.isInvalidated };
};
afterEach(() => fake.reset());

describe("Home is read again after", () => {
  it.each<[string, () => { mutateAsync: (input: never) => Promise<unknown> }, unknown]>([
    ["a member of the week is picked", usePickHighlight, { week: "2026-12-21", member: "m1" }],
    ["a weekly question is set", useSetWeeklyQuestion, { week: "2026-12-21", question: "What are you making?" }],
    ["an automation is deleted", useDeleteAutomation, "a1"],
    ["a form is made", useCreateAdminForm, { title: "Open studio" }],
    ["a form is deleted", useDeleteAdminForm, "f1"],
    ["the Gmail account is disconnected", useDisconnectGmail, undefined],
  ])("%s", async (_, hook, input) => {
    const { qc, stale } = seeded();
    const { result } = renderHook(() => hook(), { wrapper: ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider> });
    expect(stale()).toBe(false);
    await act(() => result.current.mutateAsync(input as never));
    expect(stale()).toBe(true);
  });

  it("a portrait is put up or taken away", async () => {
    const { qc, stale } = seeded();
    await refreshPhotos(qc);
    expect(stale()).toBe(true);
  });
});
