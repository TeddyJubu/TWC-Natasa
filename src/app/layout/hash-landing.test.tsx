// @vitest-environment jsdom
// A page opened at a section keeps to it while the page grows, until she moves herself (the real scroll: e2e/browser-pass.spec.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { cameBack, useHashLanding } from "./hash-landing";

let grow: () => void = () => {};
let moved: (type: string) => void = () => {};
const history = { subscribe: (cb: (m: { location: never; action: { type: never } }) => void) => { moved = (type) => cb({ location: {} as never, action: { type: type as never } }); return () => {}; } };
const watching = vi.fn();
const landed = vi.fn();
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { grow = callback; }
    observe() { watching(true); }
    disconnect() { watching(false); grow = () => {}; }
  });
  document.body.innerHTML = '<section id="letter"></section>';
  document.getElementById("letter")!.scrollIntoView = landed;
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); window.location.hash = ""; });

it("brings the section back as the page grows, and stops once she scrolls", () => {
  window.location.hash = "#letter";
  renderHook(() => useHashLanding("/", history));
  grow();
  grow();
  expect(landed).toHaveBeenCalledTimes(2);
  window.dispatchEvent(new Event("wheel"));
  grow();
  expect(landed).toHaveBeenCalledTimes(2);
  expect(watching).toHaveBeenLastCalledWith(false);
});

it("leaves a reload, Back and Forward where she had scrolled, and lands again on a link followed after them", () => {
  window.location.hash = "#letter";
  const entries = vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ type: "reload" } as unknown as PerformanceEntry]);
  const { rerender } = renderHook(({ path }) => useHashLanding(path, history), { initialProps: { path: "/" } });
  expect(watching).not.toHaveBeenCalled();
  moved("BACK");
  expect(cameBack()).toBe(true);
  rerender({ path: "/partnerships" });
  expect(watching).not.toHaveBeenCalled();
  moved("PUSH");
  expect(cameBack()).toBe(false);
  rerender({ path: "/about" });
  expect(watching).toHaveBeenLastCalledWith(true);
  entries.mockRestore();
});

it("watches nothing on a page opened at its top, or at a name that can't be read", () => {
  renderHook(() => useHashLanding("/", history));
  window.location.hash = "#%E0%A4%A";
  renderHook(() => useHashLanding("/about", history));
  expect(watching).not.toHaveBeenCalled();
});
