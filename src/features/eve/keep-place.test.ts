// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useKeepPlace } from "./keep-place";

afterEach(() => vi.unstubAllGlobals());

/** A log of 3000px of talk that clamps its scroll to its end as a browser does. */
function chat() {
  let resized = () => {};
  vi.stubGlobal("ResizeObserver", class { constructor(run: () => void) { resized = run; } observe() {} disconnect() {} });
  const el = document.createElement("div");
  let height = 600, top = 0;
  const clamp = (y: number) => Math.max(0, Math.min(y, 3000 - height));
  Object.defineProperty(el, "clientHeight", { get: () => height });
  Object.defineProperty(el, "scrollTop", { get: () => (height ? clamp(top) : 0), set: (y: number) => { if (height) top = clamp(y); } });
  renderHook(() => useKeepPlace({ current: el }));
  return {
    scroll: (y: number) => { el.scrollTop = y; el.dispatchEvent(new Event("scroll")); },
    /** `late`: the browser's own move is announced before the resize is. */
    resize: (h: number, late = false) => { height = h; if (h) top = clamp(top); if (late) el.dispatchEvent(new Event("scroll")); resized(); },
    fromEnd: () => 3000 - height - el.scrollTop,
  };
}

it.each([false, true])("keeps the newest reply in view as the keyboard opens and closes (scroll event first: %s)", (late) => {
  const log = chat();
  log.scroll(2400);
  log.resize(300, late);
  expect(log.fromEnd()).toBe(0);
  log.resize(600, late);
  expect(log.fromEnd()).toBe(0);
});
it("keeps the same last line when she has scrolled back", () => {
  const log = chat();
  log.scroll(1000);
  log.resize(300);
  expect(log.fromEnd()).toBe(1400);
  log.resize(600);
  expect(log.fromEnd()).toBe(1400);
});
it("a chat closed and opened again is where she left it", () => {
  const log = chat();
  log.scroll(1000);
  log.resize(0);
  log.resize(600);
  expect(log.fromEnd()).toBe(1400);
});
