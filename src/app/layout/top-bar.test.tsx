// @vitest-environment jsdom
// The admin pages' sticky bars (SYE-76): the menu bar below lg and the TopBar from lg. The page keeps the showing bar's
// measured height clear through --twc-header-h, the one variable the page's scroll-padding reads (twc.css), so a
// control focused with Tab never sits under it. Before, /admin/members tabbed "Decline …" under the TopBar at 1440 and
// under the menu bar at 390. The menu bar is the shell's banner landmark.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, within } from "@testing-library/react";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
vi.mock("./sign-out", () => ({ useSignOut: () => ({ signOut: () => undefined, error: null }) }));
vi.mock("@/features/admin/waiting", () => ({ useWaitingCounts: () => ({}) }));
// The bell reads her notifications (its own test: src/features/notifications/bell.test.tsx); here it is just a box.
vi.mock("@/features/notifications/Bell", () => ({ NotificationBell: () => <button type="button">Notifications</button> }));
import { AppShell, TopBar } from "./AppShell";

/** Each observed bar's ResizeObserver callback, and what the layout says of it: is it sticky, how tall is it. */
const watchers = new Map<Element, () => void>();
const layout = new Map<Element, { position: string; height: number }>();
const resize = () => watchers.forEach((cb) => cb());
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class {
    cb: () => void;
    constructor(cb: () => void) { this.cb = cb; }
    observe(el: Element) { watchers.set(el, this.cb); }
    disconnect() { for (const [el, cb] of watchers) if (cb === this.cb) watchers.delete(el); }
  });
  const real = window.getComputedStyle;
  vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
    const style = real(el, pseudo);
    Object.defineProperty(style, "position", { get: () => layout.get(el)?.position ?? "static", configurable: true });
    return style;
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return { height: layout.get(this)?.height ?? 0 } as DOMRect;
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.documentElement.removeAttribute("style"); watchers.clear(); layout.clear(); });
const kept = () => document.documentElement.style.getPropertyValue("--twc-header-h");

it("keeps the sticky TopBar's height clear, follows it as it changes, and clears it when it stops sticking or goes", () => {
  layout.set(document.body, { position: "static", height: 0 });
  const view = render(<TopBar title="People" heading who={{ name: "Fiona Torres" }} />);
  const bar = view.container.firstElementChild!;
  layout.set(bar, { position: "sticky", height: 120.2 });
  resize();
  expect(kept()).toBe("121px");
  layout.set(bar, { position: "sticky", height: 64 });
  resize();
  expect(kept()).toBe("64px");
  layout.set(bar, { position: "static", height: 140 }); // below lg
  resize();
  expect(kept()).toBe("");
  layout.set(bar, { position: "sticky", height: 64 });
  resize();
  view.unmount();
  expect(kept()).toBe("");
});

it("keeps clear whichever bar shows: the menu bar on a phone, the TopBar from lg, and a hidden bar never clears the other's", () => {
  const view = render(<AppShell page="/admin/members"><main id="main" tabIndex={-1}><TopBar title="People" heading /></main></AppShell>);
  const menu = view.getByRole("banner"), topBar = view.getByRole("heading", { name: "People" }).parentElement!;
  layout.set(menu, { position: "sticky", height: 64 }); // 390: the menu bar shows, the TopBar scrolls
  layout.set(topBar, { position: "static", height: 140 });
  resize();
  expect(kept()).toBe("64px");
  layout.set(menu, { position: "sticky", height: 0 }); // 1440: the menu bar is display:none, the TopBar sticks
  layout.set(topBar, { position: "sticky", height: 121 });
  resize();
  expect(kept()).toBe("121px");
  layout.set(menu, { position: "sticky", height: 64 }); // and back: the TopBar no longer clears the menu bar's height
  layout.set(topBar, { position: "static", height: 140 });
  resize();
  expect(kept()).toBe("64px");
});

it("makes her account link a 44px target", () => {
  const { getByRole } = render(<TopBar title="People" who={{ name: "Fiona Torres" }} />);
  expect(getByRole("link", { name: "Fiona Torres, your account" }).className).toMatch(/\bmin-h-11\b/);
});

it("puts the phone menu bar in the shell's banner landmark, with the menu button in it", () => {
  const { getByRole } = render(<AppShell page="/admin/members"><main id="main" tabIndex={-1} /></AppShell>);
  expect(within(getByRole("banner")).getByRole("button", { name: "Open menu" })).toBeTruthy();
});
