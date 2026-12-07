// @vitest-environment jsdom
// The save bar gives the page its measured height while it is open (audit A-46), so the page's scroll-padding-bottom
// keeps a focused field above it however the bar wraps on a narrow screen.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { SaveActions } from "./SaveActions";

let resize: (() => void) | undefined;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { resize = cb; } observe() {} disconnect() { resize = undefined; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.documentElement.removeAttribute("style"); });

const bar = (open: boolean) => (
  <SaveActions formId="f" dirty={open} pending={false} saved={false} error={null} onSubmit={() => {}} onDiscard={() => {}} onPreview={() => {}} />
);
const height = () => document.documentElement.style.getPropertyValue("--twc-savebar-h");

it("sets --twc-savebar-h to the open bar's height plus its offset, follows it as it wraps, and clears it when it closes", () => {
  let h = 68;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ height: h } as DOMRect));
  const view = render(bar(false));
  expect(height()).toBe("");
  view.rerender(bar(true));
  expect(height()).toBe("92px");
  h = 140.4; // wrapped onto more lines
  resize!();
  expect(height()).toBe("165px");
  view.rerender(bar(false));
  expect(height()).toBe("");
});

it("lets clicks through to the page while it is closed: the sticky strip it sits in takes none, only the open bar does", () => {
  const { container } = render(bar(false));
  const strip = container.firstElementChild as HTMLElement;
  expect(strip.className).toMatch(/\bsticky\b/);
  expect(strip.className).toMatch(/\bpointer-events-none\b/);
  expect((strip.querySelector(".app-savebar") as HTMLElement).className).toMatch(/\bpointer-events-auto\b/);
});
