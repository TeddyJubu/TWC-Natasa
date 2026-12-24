// @vitest-environment jsdom
// The one unsaved-changes guard every editor uses (audit A-48): the router blocker it registers and the question it asks.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";

type At = { pathname: string; search?: Record<string, unknown> };
type Move = { current: At; next: At };
type BlockerOpts = { shouldBlockFn: (move: Move) => Promise<boolean>; disabled?: boolean; enableBeforeUnload?: boolean };
const blocker = vi.hoisted(() => ({ opts: undefined as BlockerOpts | undefined }));
const ask = vi.hoisted(() => vi.fn<(message: string, label: string, danger?: boolean, cancel?: string) => Promise<boolean>>());
vi.mock("@tanstack/react-router", () => ({ useBlocker: (opts: BlockerOpts) => { blocker.opts = opts; return { status: "idle" }; } }));
vi.mock("./confirm", () => ({ askConfirm: ask }));

import { useUnsavedGuard } from "./unsaved-guard";
import { hasUnsavedWork } from "./unsaved-work";

afterEach(() => { cleanup(); ask.mockReset(); blocker.opts = undefined; });
const away: Move = { current: { pathname: "/admin/forms/f1" }, next: { pathname: "/admin/people" } };

describe("useUnsavedGuard", () => {
  it("guards nothing while there is nothing unsaved", () => {
    renderHook(() => useUnsavedGuard(false, "this event"));
    expect(blocker.opts).toMatchObject({ disabled: true, enableBeforeUnload: false });
  });

  it("with unsaved work, asks before another page: Stay keeps her here, Leave lets her go", async () => {
    renderHook(() => useUnsavedGuard(true, "this event"));
    expect(blocker.opts).toMatchObject({ disabled: false, enableBeforeUnload: true });
    ask.mockResolvedValueOnce(false);
    await expect(blocker.opts!.shouldBlockFn(away)).resolves.toBe(true);
    expect(ask).toHaveBeenCalledWith("Leave this page? Your unsaved changes to this event will be lost.", "Leave", true, "Stay");
    ask.mockResolvedValueOnce(true);
    await expect(blocker.opts!.shouldBlockFn(away)).resolves.toBe(false);
  });

  it("counts as the page's unsaved work while it is dirty and on the page, however many guards it has", () => {
    const { rerender } = renderHook(({ dirty }) => useUnsavedGuard(dirty, "this form"), { initialProps: { dirty: false } });
    expect(hasUnsavedWork()).toBe(false);
    rerender({ dirty: true });
    const other = renderHook(() => useUnsavedGuard(true, "this form’s wording"));
    rerender({ dirty: false });
    expect(hasUnsavedWork()).toBe(true);
    other.unmount();
    expect(hasUnsavedWork()).toBe(false);
  });

  it("asks where the page says a move of its own address drops the draft", async () => {
    renderHook(() => useUnsavedGuard(true, "this article", (current, next) => current.edit !== next.edit));
    const at = (search: Record<string, unknown>) => ({ pathname: "/my-articles", search });
    ask.mockResolvedValueOnce(false);
    await expect(blocker.opts!.shouldBlockFn({ current: at({ edit: "new" }), next: at({}) })).resolves.toBe(true);
    await expect(blocker.opts!.shouldBlockFn({ current: at({ edit: "new" }), next: at({ edit: "new" }) })).resolves.toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("waits for a save already on its way, and asks only when something is still unsaved after it", async () => {
    let land = () => {};
    const out = new Promise<void>((done) => { land = done; });
    const { rerender } = renderHook(({ dirty }) => useUnsavedGuard(dirty, "your lexicon", undefined, () => out), { initialProps: { dirty: true } });
    const first = blocker.opts!.shouldBlockFn(away);
    rerender({ dirty: false });
    land();
    await expect(first).resolves.toBe(false);
    expect(ask).not.toHaveBeenCalled();
    rerender({ dirty: true }); // the save failed, or another field is still waiting
    ask.mockResolvedValueOnce(false);
    await expect(blocker.opts!.shouldBlockFn(away)).resolves.toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("never asks for a move that keeps the pathname (a page's own tabs, search or hash change only those)", async () => {
    renderHook(() => useUnsavedGuard(true, "this event"));
    await expect(blocker.opts!.shouldBlockFn({ current: away.current, next: away.current })).resolves.toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });
});
