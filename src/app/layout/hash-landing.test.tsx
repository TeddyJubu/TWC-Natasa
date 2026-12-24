// @vitest-environment jsdom
// A page opened at a section keeps to it while the page grows, until she moves herself (the real scroll: e2e/browser-pass.spec.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { useHashLanding } from "./hash-landing";

let grow: () => void = () => {};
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
  renderHook(() => useHashLanding("/"));
  grow();
  grow();
  expect(landed).toHaveBeenCalledTimes(2);
  window.dispatchEvent(new Event("wheel"));
  grow();
  expect(landed).toHaveBeenCalledTimes(2);
  expect(watching).toHaveBeenLastCalledWith(false);
});

it("watches nothing on a page opened at its top, or at a name that can't be read", () => {
  renderHook(() => useHashLanding("/"));
  window.location.hash = "#%E0%A4%A";
  renderHook(() => useHashLanding("/about"));
  expect(watching).not.toHaveBeenCalled();
});
