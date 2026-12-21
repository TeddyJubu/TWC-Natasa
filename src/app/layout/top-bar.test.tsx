// @vitest-environment jsdom
// The admin pages' sticky bars (SYE-76): the menu bar below lg and the TopBar from lg. The page keeps the showing bar's
// measured height clear through --twc-header-h, the one variable the page's scroll-padding reads (twc.css), so a
// control focused with Tab never sits under it. Before, /admin/members tabbed "Decline …" under the TopBar at 1440 and
// under the menu bar at 390. The menu bar is the shell's banner landmark. Who is signed in is drawn once: in the menu bar
// below lg, where the page head is the title alone (so it keeps one shape on every page), in the TopBar from lg.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, within } from "@testing-library/react";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
vi.mock("./sign-out", () => ({ useSignOut: () => ({ signOut: () => undefined, error: null }) }));
vi.mock("@/features/admin/waiting", () => ({ useWaitingCounts: () => ({}), useMailOn: () => false }));
// The bell reads her notifications (its own test: src/features/notifications/bell.test.tsx); here it is just a box.
vi.mock("@/features/notifications/Bell", () => ({ NotificationBell: () => <button type="button">Notifications</button> }));
import { AppShell, AreaTabs, TopBar } from "./AppShell";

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
  const view = render(<TopBar title="People" heading />);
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

const people = (
  <AppShell page="/admin/members" who={{ name: "Fiona Torres" }}><main id="main" tabIndex={-1}><TopBar title="People" heading /><AreaTabs page="/admin/members" /></main></AppShell>
);
const belowLg = () => vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("64rem"), addEventListener: () => undefined, removeEventListener: () => undefined }));

it("from lg draws her bell and profile link once, in the TopBar with her name", () => {
  const { getByRole } = render(people);
  const link = getByRole("link", { name: "Fiona Torres, your profile" });
  expect(link.className).toMatch(/\bmin-h-11\b/);
  expect(link.textContent).toContain("Fiona Torres");
  expect(getByRole("button", { name: "Notifications" }).closest("main")).not.toBeNull();
});

it("below lg draws them once, in the menu bar with Eve, and leaves the page head the title alone", () => {
  belowLg();
  const { getByRole } = render(people);
  const bar = within(getByRole("banner"));
  const link = getByRole("link", { name: "Fiona Torres, your profile" }); // once on the page
  expect(getByRole("banner").contains(link)).toBe(true);
  expect(link.className).toMatch(/\bmin-h-11\b.*\bw-11\b/);
  for (const name of ["Open Eve", "Notifications", "Open menu"]) expect(bar.getByRole("button", { name })).toBeTruthy();
  const title = getByRole("heading", { name: "People" });
  expect([...title.parentElement!.children]).toEqual([title]);
  expect(title.className).not.toMatch(/(^|\s)truncate/); // a long title wraps below lg, on one line only from lg
});

it("opens an area's row of tabs with the current one in view", () => {
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
    return (this.getAttribute("aria-current") === "page" && this.closest("nav")?.getAttribute("aria-label") === "People pages"
      ? { left: 600, width: 100, height: 44 } : { left: 0, width: 390, height: 44 }) as DOMRect;
  });
  const { getByRole } = render(people);
  expect(getByRole("navigation", { name: "People pages" }).scrollLeft).toBe(455); // its middle, 650, moved to the row's, 195
});

it("puts the phone menu bar in the shell's banner landmark, with the menu button in it", () => {
  const { getByRole } = render(<AppShell page="/admin/members"><main id="main" tabIndex={-1} /></AppShell>);
  expect(within(getByRole("banner")).getByRole("button", { name: "Open menu" })).toBeTruthy();
});

it("says Admin in a solid flag over the sidebar's links, on every admin page (owner's ask: make it clear this is an admin)", () => {
  for (const page of ["/admin", "/admin/members"] as const) {
    const { container } = render(<AppShell page={page}><main id="main" tabIndex={-1} /></AppShell>);
    const side = within(container.querySelector("aside")!);
    const flag = side.getByText("Admin");
    expect(flag.classList.contains("twc-flag--solid")).toBe(true);
    expect(flag.compareDocumentPosition(side.getByRole("navigation", { name: "Main" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    cleanup();
  }
});
