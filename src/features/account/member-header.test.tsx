// @vitest-environment jsdom
// The member header (AirShell) after the UX audit of 2026-12-16: the account menu's current row, its arrow keys and hover
// delay, the phone's focus order, back to top, the trigger's name, the menu's links from every page, her Business
// messages, and the stuck header's edge (NAV-01, NAV-03, NAV-04, NAV-05, NAV-06, NAV-07, NAV-08, ACC-17).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@/features/notifications/Bell", () => ({ NotificationBell: () => <button type="button" className="air-bell">Notifications</button> }));
// The router's Link says how it decides it is "active", so a test can read it (the stub draws a plain anchor).
vi.mock("@tanstack/react-router", async (orig) => {
  const stubs = (await import("@/test/dom")).routerStubs;
  type Props = Parameters<typeof stubs.Link>[0] & { activeOptions?: { exact?: boolean; includeHash?: boolean } };
  return { ...(await orig<object>()), ...stubs, Link: ({ activeOptions, ...props }: Props) => <stubs.Link {...props} data-exact={activeOptions?.exact && activeOptions.includeHash ? "" : undefined} /> };
});

import { AirShell, MENU_HOVER_DELAY, type AirPage } from "./AirShell";
import { SETTLE_MS } from "./BackToTop";
import { MemberFrame } from "./MemberFrame";

const css = (file: string) => readFileSync(resolve(process.cwd(), file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const at = (path: string) => window.history.replaceState(null, "", path);

function shell(props: { viewer?: object;  page?: AirPage; declined?: boolean; leads?: boolean; admin?: boolean; name?: string; number?: number | null } = {}) {
  const { viewer, page, declined, leads, admin = false, name = "Rosa Diaz", number = 12 } = props;
  return renderWithQueries(
    <AirShell page={page} admin={admin} declined={declined} leads={leads} name={name} catalogueNumber={number}>
      <main id="main" tabIndex={-1}><section id="profile"><h2>Profile</h2></section></main>
    </AirShell>,
    viewer ? [[["viewer"], viewer]] : [],
  );
}
const trigger = () => screen.getByRole("button", { name: /account menu/ });
const menu = () => screen.getByRole("navigation", { name: "My account", hidden: true });
const rows = () => [...menu().querySelectorAll<HTMLElement>("a[href], button")];
const open = () => { fireEvent.click(trigger()); return rows(); };
const key = (el: Element, k: string) => fireEvent.keyDown(el, { key: k });

afterEach(() => { cleanup(); at("/"); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("the account menu's current row (NAV-01)", () => {
  it("is marked by aria-current, which menu.css draws as a 2px ink bar, keeping the tint for the pointer alone", () => {
    shell();
    const current = open().find((a) => a.getAttribute("aria-current") === "location");
    expect(current?.textContent).toBe("Profile");
    const menuCss = css("src/ui/menu.css");
    const rule = /\.ui-menu-row\[aria-current\] \{([^}]*)\}/.exec(menuCss)?.[1] ?? "";
    expect(rule).toMatch(/box-shadow: inset 2px 0 0 var\(--color-sb-ink\)/);
    expect(rule).not.toMatch(/background/); // no fill: the fill is the pointer's
    // The pointer's tint reaches every row, the current one too, and nothing else fills a row.
    expect(menuCss).toMatch(/@media \(hover: hover\) \{ li > \.ui-menu-row:hover \{ background: var\(--ui-tint\); \} \}/);
    expect(menuCss).not.toMatch(/:not\(\[aria-current\]\)|var\(--ui-fill\)/);
  });
});

describe("the account menu's keys (NAV-03)", () => {
  it("↓ and ↑ move along it and wrap at its ends; Home and End go to the first and last; ← and → do nothing", () => {
    shell();
    const all = open();
    expect(all.map((r) => r.textContent).at(-1)).toBe("Sign out");
    all[0]!.focus();
    key(all[0]!, "ArrowDown");
    expect(document.activeElement).toBe(all[1]);
    key(all[1]!, "ArrowUp");
    expect(document.activeElement).toBe(all[0]);
    key(all[0]!, "ArrowUp");
    expect(document.activeElement).toBe(all.at(-1));
    key(all.at(-1)!, "ArrowDown");
    expect(document.activeElement).toBe(all[0]);
    key(all[0]!, "End");
    expect(document.activeElement).toBe(all.at(-1));
    key(all.at(-1)!, "Home");
    expect(document.activeElement).toBe(all[0]);
    key(all[0]!, "ArrowRight");
    key(all[0]!, "ArrowLeft");
    expect(document.activeElement).toBe(all[0]);
  });

  it("Escape closes it and puts focus back on her avatar", async () => {
    shell();
    const all = open();
    all[2]!.focus();
    key(all[2]!, "Escape");
    await waitFor(() => expect(trigger().getAttribute("aria-expanded")).toBe("false"));
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
  });
});

describe("the account menu on hover (NAV-04)", () => {
  // jsdom has no PointerEvent; ui-sdk's hover opening reads one.
  class Pointer extends MouseEvent {
    pointerType: string; pointerId = 1;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerType = init.pointerType ?? "mouse"; }
  }
  it("waits a moment's rest on her avatar before it opens, and still opens on hover", async () => {
    vi.stubGlobal("PointerEvent", globalThis.PointerEvent ?? Pointer);
    vi.useFakeTimers();
    expect(MENU_HOVER_DELAY).toBe(150);
    shell();
    fireEvent.pointerEnter(trigger(), { pointerType: "mouse" });
    await act(async () => { vi.advanceTimersByTime(MENU_HOVER_DELAY - 20); });
    expect(trigger().getAttribute("aria-expanded")).toBe("false"); // a pointer passing by leaves it shut
    await act(async () => { vi.advanceTimersByTime(40); });
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    vi.unstubAllGlobals();
  });

  // The production re-check: a pointer that crosses her avatar slowly was there for the whole delay, and the timer ui-sdk
  // starts on arrival opened the menu on its way past. A rest is the pointer staying still, not a time since it came.
  const arrive = (x: number) => {
    fireEvent.pointerOver(trigger(), { pointerType: "mouse", clientX: x, clientY: 20 }); // React's own enter
    fireEvent.pointerEnter(trigger(), { pointerType: "mouse", clientX: x, clientY: 20 }); // ui-sdk's
  };
  const moveTo = (x: number) => fireEvent.pointerMove(trigger(), { pointerType: "mouse", clientX: x, clientY: 20 });
  const wait = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
  const expanded = () => trigger().getAttribute("aria-expanded");

  it("stays shut for a pointer that crosses her avatar slowly, and opens once the pointer stops on it", async () => {
    vi.stubGlobal("PointerEvent", globalThis.PointerEvent ?? Pointer);
    vi.useFakeTimers();
    shell();
    arrive(0);
    // Across the button over 0.6 s, four times the delay, 8px every 50ms.
    for (let x = 8; x <= 96; x += 8) { moveTo(x); await wait(50); }
    expect(expanded()).toBe("false");
    // Stopped at 96 50ms ago; a tremble of a few pixels since is still a rest.
    moveTo(98);
    await wait(MENU_HOVER_DELAY - 50 - 20);
    expect(expanded()).toBe("false");
    await wait(40);
    expect(expanded()).toBe("true");
    vi.unstubAllGlobals();
  });

  it("doesn't come back on a nudge after Escape shut it, until the pointer has left and come back", async () => {
    vi.stubGlobal("PointerEvent", globalThis.PointerEvent ?? Pointer);
    vi.useFakeTimers();
    shell();
    arrive(10);
    await wait(MENU_HOVER_DELAY + 20);
    expect(expanded()).toBe("true");
    key(menu(), "Escape");
    await wait(MENU_HOVER_DELAY);
    expect(expanded()).toBe("false");
    moveTo(30);
    await wait(MENU_HOVER_DELAY * 3);
    expect(expanded()).toBe("false");
    fireEvent.pointerLeave(trigger(), { pointerType: "mouse", clientX: 200, clientY: 20 });
    fireEvent.pointerOut(trigger(), { pointerType: "mouse", clientX: 200, clientY: 20 });
    await wait(300);
    arrive(12);
    await wait(MENU_HOVER_DELAY + 20);
    expect(expanded()).toBe("true");
    vi.unstubAllGlobals();
  });

  it("leaves touch alone: a tap opens it, no hover", async () => {
    vi.stubGlobal("PointerEvent", globalThis.PointerEvent ?? Pointer);
    vi.useFakeTimers();
    shell();
    fireEvent.pointerOver(trigger(), { pointerType: "touch", clientX: 0, clientY: 20 });
    fireEvent.pointerEnter(trigger(), { pointerType: "touch", clientX: 0, clientY: 20 });
    fireEvent.pointerMove(trigger(), { pointerType: "touch", clientX: 30, clientY: 20 });
    await wait(MENU_HOVER_DELAY * 3);
    expect(expanded()).toBe("false");
    vi.unstubAllGlobals();
  });
});

describe("picking a section from the menu on /account (the re-check's focus on BODY)", () => {
  it("lands the reader on that section's heading, without a second scroll, and shuts the menu", async () => {
    at("/account");
    const scrolls = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
    renderWithQueries(
      <AirShell page="/account" admin={false} name="Rosa Diaz" catalogueNumber={12}>
        <main id="main" tabIndex={-1}>
          <section id="profile"><h1>Rosa Diaz</h1></section>
          <section id="visibility"><h2>Visibility</h2><p>Who sees you</p></section>
          <section id="unlocks"><h2>Unlocks</h2><div id="weekly"><h3>This week’s question</h3></div></section>
        </main>
      </AirShell>,
    );
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    fireEvent.click(open().find((r) => r.textContent === "Visibility")!);
    const heading = screen.getByRole("heading", { name: "Visibility" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(heading.getAttribute("tabindex")).toBe("-1");
    expect(focus).toHaveBeenCalledWith({ preventScroll: true }); // the anchor scrolls; focus doesn't scroll again
    expect(scrolls).not.toHaveBeenCalled();
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    // A row of the panel that stands in for a members' card: its h3.
    fireEvent.click(open().find((r) => r.textContent === "This week’s question")!);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "This week’s question" })));
  });
});

describe("the header's order (NAV-05)", () => {
  // The phone's two rows: the lockup with the bell and her avatar, then the links. Tab follows the DOM.
  const order = (header: HTMLElement) => [...header.children].filter((c) => !c.matches("[aria-hidden='true'].air-top-edge")).map((c) => c.className.split(" ").find((n) => /^air-(brand|acts|nav)$/.test(n)));

  it("puts the bell and her avatar right after the lockup, before the links", () => {
    shell();
    expect(order(screen.getByRole("banner"))).toEqual(["air-brand", "air-acts", "air-nav"]);
    // Tab: the lockup, the bell, her avatar, then Feed.
    const stops = [...screen.getByRole("banner").querySelectorAll<HTMLElement>("a[href], button")].filter((e) => !e.closest("[aria-label='My account']"));
    expect(stops.slice(0, 4).map((e) => e.getAttribute("aria-label") ?? e.textContent)).toEqual(["The Women’s Collective home", "Notifications", "Rosa Diaz, Member, account menu", "Feed"]);
  });

  it("is the server's frame's order too, so nothing moves when the page arrives", () => {
    at("/feed");
    renderWithQueries(<MemberFrame />);
    expect(order(screen.getByRole("banner"))).toEqual(["air-brand", "air-acts", "air-nav"]);
  });

  it("draws them after the links where the header is one row, and in the DOM's order on phones", () => {
    const app = css("src/app/twc-app.css");
    expect(app).toMatch(/\n\.air-acts \{ order: 1;/);
    expect(app).toMatch(/@media \(max-width: 640px\) \{[^@]*\.air-acts \{ order: 0;/);
  });
});

describe("back to top (NAV-06)", () => {
  let scrollTo: ReturnType<typeof vi.fn>;
  const reduced = (on: boolean) => {
    window.matchMedia = ((q: string) => ({ matches: on && q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  };
  // It decides once the page is still (SETTLE_MS after the last scroll), so it never blinks as rows pass under it.
  const scrollBy = async (y: number, settle = true) => {
    Object.defineProperty(window, "scrollY", { configurable: true, value: y });
    await act(async () => { window.dispatchEvent(new Event("scroll")); vi.advanceTimersByTime(settle ? SETTLE_MS + 20 : 20); });
  };
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    scrollTo = vi.fn();
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
  });
  afterEach(() => {
    Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    delete (document as { elementsFromPoint?: unknown }).elementsFromPoint;
  });

  const button = () => screen.getByRole("button", { name: "Back to top", hidden: true });
  const shown = () => button().closest(".air-totop")!.hasAttribute("data-shown");

  it("shows only once she is a screen down, and is out of reach until then", async () => {
    reduced(false);
    shell();
    expect(shown()).toBe(false);
    expect(button().closest("[inert]")).toBeTruthy();
    await scrollBy(799);
    expect(shown()).toBe(false);
    await scrollBy(1200);
    expect(shown()).toBe(true);
    expect(button().closest("[inert]")).toBeNull();
    await scrollBy(100);
    expect(shown()).toBe(false);
  });

  it("shows once she stops scrolling, and goes at once back near the top", async () => {
    reduced(false);
    shell();
    await scrollBy(1200, false);
    expect(shown()).toBe(false); // still scrolling
    await act(async () => { vi.advanceTimersByTime(SETTLE_MS); });
    expect(shown()).toBe(true);
    await scrollBy(300, false);
    expect(shown()).toBe(false); // at once, no wait
  });

  // The re-check: at rest in the corner it sat on the end of a fold's row, a field or a select. Whatever the page has
  // under the corner when it comes to rest decides.
  it("steps aside when the page comes to rest with a control under its corner, and comes back when that has scrolled on", async () => {
    reduced(false);
    shell();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 700, top: 1100, right: 744, bottom: 1144, width: 44, height: 44, x: 700, y: 1100, toJSON() {} } as DOMRect);
    const disc = button().closest(".air-totop")!;
    const row = document.createElement("button"); // a fold's row, its button stretched over it
    const words = document.createElement("p");
    let under: Element = row;
    const seen: [number, number][] = [];
    document.elementsFromPoint = (x: number, y: number) => { seen.push([x, y]); return [button(), disc, under, document.body]; };
    await scrollBy(2000);
    expect(shown()).toBe(false);
    expect(seen.length).toBeGreaterThan(0);
    for (const [x, y] of seen) { expect(x).toBeGreaterThanOrEqual(700); expect(x).toBeLessThanOrEqual(744); expect(y).toBeGreaterThanOrEqual(1100); expect(y).toBeLessThanOrEqual(1144); }
    under = words;
    await scrollBy(2100);
    expect(shown()).toBe(true);
    under = document.createElement("input");
    await scrollBy(2200);
    expect(shown()).toBe(false);
  });

  it("glides back to the top and moves focus to the header, where the bell and her menu are next", async () => {
    reduced(false);
    shell();
    await scrollBy(2400);
    fireEvent.click(button());
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
    expect(document.activeElement).toBe(screen.getByRole("banner"));
    expect(screen.getByRole("banner").getAttribute("tabindex")).toBe("-1");
  });

  it("jumps with no glide under reduced motion", async () => {
    reduced(true);
    shell();
    await scrollBy(2400);
    fireEvent.click(button());
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "auto" });
    expect(document.activeElement).toBe(screen.getByRole("banner"));
  });

  it("is a 44px ink disc, only below 1101px, hidden while she edits, and still under reduced motion", () => {
    const app = css("src/app/twc-app.css");
    const src = readFileSync(resolve(process.cwd(), "src/features/account/BackToTop.tsx"), "utf8");
    expect(src).toMatch(/<IconButton look="solid" label="Back to top"/); // the library's 44px button (--ui-control-h)
    expect(app).toMatch(/\.air-totop \{ display: none; \}\s*@media \(max-width: 1100px\) \{\s*\.air-totop \{[^}]*position: fixed;[^}]*display: block;/);
    // Gone while she edits: a field focused or any save bar up, so it never sits on a field's end or a row's value (re-check).
    const hide = /(html:has\([^{]+\) \.air-totop,?\s*)+\{\s*visibility: hidden; opacity: 0;/.exec(app)?.[0] ?? "";
    expect(hide).toContain("html:has(:is(input:not([type=\"hidden\"]), textarea, select, [contenteditable]:not([contenteditable=\"false\"]), [role=\"combobox\"]):focus) .air-totop");
    expect(hide).toContain("html:has(.app-savebar:not([data-away])) .air-totop");
    expect(hide).toContain("html:has(.air-formbar[data-floats]) .air-totop");
    expect(app).not.toMatch(/\.air-totop \{ bottom: var\(--twc-savebar-h/);
    expect(app).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^@]*\.air-totop > \*, \.air-totop\[data-shown\] > \* \{ translate: none; transition: none;/);
    // Only the disc slides: the fixed box BackToTop measures stays where the disc rests, shown or hidden.
    const box = /@media \(max-width: 1100px\) \{\s*(?:\/\*[^]*?\*\/\s*)?\.air-totop \{([^}]*)\}/.exec(app)?.[1] ?? "";
    expect(box).toContain("position: fixed;");
    expect(box).not.toContain("translate");
    expect(app).not.toMatch(/\.air-totop(\[data-shown\])? \{[^}]*translate/);
  });
});

describe("the menu's trigger (NAV-07)", () => {
  it("is named by her name, never the initials drawn on it, which are hidden from the name", () => {
    shell({ name: "Ursula Ames", number: null });
    const t = trigger();
    expect(t.getAttribute("aria-label")).toBe("Ursula Ames, account menu");
    // Her initials are drawn by CSS from data-initials, inside the avatar's aria-hidden: no text node in the button.
    const drawn = t.querySelector<HTMLElement>(".air-me-initials")!;
    expect(drawn.dataset.initials).toBe("UA");
    expect(drawn.closest("[aria-hidden='true']")).toBeTruthy();
    expect(t.textContent).toBe("");
    expect(css("src/app/twc-app.css")).toMatch(/\.air-me-initials::before \{ content: attr\(data-initials\); \}/);
    cleanup();
    // With a flag, the only words on it are the flag's, and they are in its name.
    shell({ name: "Ursula Ames", number: 12 });
    expect(trigger().textContent).toBe("Member");
    expect(trigger().getAttribute("aria-label")).toBe("Ursula Ames, Member, account menu");
  });
});

describe("the menu's links from every page (NAV-08 and #342's review)", () => {
  it("names Notifications so in the menu", () => {
    shell();
    expect(open().some((r) => r.textContent === "Notifications" && r.getAttribute("href") === "/account/notifications")).toBe(true);
  });

  it("are in-page anchors on /account itself", () => {
    at("/account");
    shell({ page: "/account" });
    expect(open().find((r) => r.textContent === "Visibility")?.getAttribute("href")).toBe("#visibility");
  });

  it.each(["/account/billing", "/account/notifications", "/feed", "/directory", "/calendar"] as const)("lead to /account#… from %s", (page) => {
    at(page);
    shell({ page });
    const sections = open().filter((r) => r.tagName === "A" && !["Notifications"].includes(r.textContent ?? ""));
    expect(sections.length).toBeGreaterThan(3);
    for (const a of sections) {
      expect(a.getAttribute("href")).toMatch(/^\/account#[\w-]+$/);
      // Not "active" under /account/…: the router would mark every section there aria-current.
      expect(a.hasAttribute("data-exact"), a.textContent!).toBe(true);
    }
    expect(menu().querySelector("[aria-current='location']")).toBeNull(); // no card of this page is "here"
  });

  it("marks My profile in the member nav on billing, as on /account", () => {
    at("/account/billing");
    shell({ page: "/account/billing" });
    expect(within(screen.getByRole("navigation", { name: "Members" })).getByRole("link", { current: "page" }).textContent).toBe("My profile");
  });
});

describe("her Business messages in the menu (#342's review)", () => {
  const leadsRow = () => rows().find((r) => r.textContent === "Messages and profile stats");

  it("are there only while /account draws them, before Account settings", () => {
    shell({ leads: true });
    const all = open().map((r) => r.textContent);
    expect(all.indexOf("Messages and profile stats")).toBe(all.indexOf("Account settings") - 1);
    cleanup();
    at("/feed");
    shell({ page: "/feed", leads: true });
    open();
    expect(leadsRow()?.getAttribute("href")).toBe("/account#leads");
  });

  it("are not offered to a member without them, nor to a declined account", () => {
    shell();
    open();
    expect(leadsRow()).toBeUndefined();
    cleanup();
    shell({ declined: true, leads: true, number: null });
    open();
    expect(leadsRow()).toBeUndefined();
  });
});

describe("the stuck header's edge (ACC-17)", () => {
  it("marks the header stuck once the pixel at the page's top has left the window, and draws a hairline then, with no layout change", () => {
    let notify: (entries: Partial<IntersectionObserverEntry>[]) => void = () => {};
    const watched: Element[] = [];
    vi.stubGlobal("IntersectionObserver", class {
      constructor(cb: (e: Partial<IntersectionObserverEntry>[]) => void) { notify = cb; }
      observe(el: Element) { watched.push(el); }
      unobserve() {}
      disconnect() {}
    });
    shell();
    const header = screen.getByRole("banner");
    expect(watched.some((el) => el.classList.contains("air-top-edge"))).toBe(true);
    act(() => notify([{ isIntersecting: false }]));
    expect(header.hasAttribute("data-stuck")).toBe(true);
    act(() => notify([{ isIntersecting: true }]));
    expect(header.hasAttribute("data-stuck")).toBe(false);
    vi.unstubAllGlobals();
    const app = css("src/app/twc-app.css");
    expect(app).toMatch(/@media \(min-width: 1101px\) \{ \.air-top\[data-stuck\] \{ box-shadow: 0 1px 0 var\(--bl-air-navy\); \} \}/);
    expect(app).toMatch(/\.air-top-edge \{ position: absolute;/);
  });
});

describe("the plans' link and her flag follow her tier (the Claude export's navLinks)", () => {
  const seen = { signedIn: true, member: true, admin: false, declined: false };
  const links = () => [...screen.getByRole("navigation", { name: "Members" }).querySelectorAll("a")].map((a) => a.textContent);
  const flag = () => document.querySelector(".air-me .twc-flag")?.textContent;

  it("a Member is offered Upgrade, a Business member and an admin see Membership, all to /membership", () => {
    for (const [props, word, worn] of [
      [{ viewer: seen }, "Upgrade", "Member"],
      [{ viewer: { ...seen, business: true } }, "Membership", "Business"],
      // An admin who is a member wears her own tier (owner's request, 2026-12-19); one who isn't is "Admin". Neither is sold an upgrade.
      [{ viewer: { ...seen, admin: true, business: true }, admin: true }, "Membership", "Business"],
      [{ viewer: { ...seen, admin: true }, admin: true }, "Membership", "Member"],
      [{ viewer: { ...seen, member: false, admin: true }, admin: true, number: null }, "Membership", "Admin"],
    ] as const) {
      shell({ page: "/membership", ...props });
      expect(links().at(-1)).toBe(word);
      const link = screen.getByRole("link", { name: word, current: "page" });
      expect(link.getAttribute("href")).toBe("/membership");
      expect(flag()).toBe(worn);
      cleanup();
    }
  });

  it("an admin has the same six links, My profile included, and the way to /admin first in her menu", () => {
    shell({ viewer: { ...seen, admin: true, business: true }, admin: true });
    expect(links()).toEqual(["Feed", "Rooms", "Directory", "Calendar", "My profile", "Membership"]);
    expect(trigger().getAttribute("aria-label")).toBe("Rosa Diaz, Business, Admin, account menu");
    const first = open()[0]!;
    expect([first.textContent, first.getAttribute("href")]).toEqual(["Admin", "/admin"]);
  });

  it("is left out before approval, and nobody's tier is guessed before it is known", () => {
    shell({ viewer: { ...seen, member: false }, number: null });
    expect(links()).toEqual(["Feed", "Calendar", "My profile"]);
    cleanup();
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    shell();
    expect(links()).not.toContain("Upgrade");
    expect(links()).not.toContain("Membership");
    vi.unstubAllGlobals();
  });

  it("every member page ends on the Star dictionary, then the footer", () => {
    shell({ viewer: seen });
    const frame = document.querySelector(".air")!;
    expect([...frame.children].slice(-2).map((el) => el.className)).toEqual(["twc-dict", "twc-footer"]);
  });
});

describe("an account that runs the club says so on every page (owner's ask: make it clear this is an admin)", () => {
  const seen = { signedIn: true, member: true, admin: false, declined: false };
  // What her avatar wears, in order, and which of it is the solid flag.
  const worn = () => [...document.querySelectorAll(".air-me-btn .twc-flag")].map((f) => [f.textContent, f.classList.contains("twc-flag--solid")]);
  const links = () => [...screen.getByRole("navigation", { name: "Members" }).querySelectorAll("a")].map((a) => a.textContent);

  it("an admin with no membership wears a solid Admin, on every page of the member frame", () => {
    for (const page of ["/account", "/feed", "/directory", "/calendar", "/membership", "/account/notifications"] as const) {
      shell({ page, viewer: { ...seen, member: false, admin: true }, admin: true, number: null });
      expect(trigger().getAttribute("aria-label")).toBe("Rosa Diaz, Admin, account menu");
      expect(worn()).toEqual([["Admin", true]]);
      cleanup();
    }
  });

  it.each(["set-up", "sign-in-again"])("so does one that has not yet passed two-step sign-in (%s), whose role is hers all the same, and no page opens for it", (secondFactor) => {
    shell({ viewer: { ...seen, member: false, admin: false, secondFactor }, number: null });
    expect(trigger().getAttribute("aria-label")).toBe("Rosa Diaz, Admin, account menu");
    expect(worn()).toEqual([["Admin", true]]);
    // What the row draws is unchanged: Rooms and Directory open only once the role is proven.
    expect(links()).not.toContain("Directory");
    expect(links()).not.toContain("Rooms");
  });

  it("an admin who is a member wears her tier and, beside it, the solid Admin", () => {
    shell({ viewer: { ...seen, admin: true, business: true }, admin: true });
    expect(worn()).toEqual([["Business", false], ["Admin", true]]);
    cleanup();
    // A role not yet proven is still hers.
    shell({ viewer: { ...seen, secondFactor: "set-up" } });
    expect(trigger().getAttribute("aria-label")).toBe("Rosa Diaz, Member, Admin, account menu");
    expect(worn()).toEqual([["Member", false], ["Admin", true]]);
  });

  it("a member never wears it, nor does anyone while it isn't known who she is", () => {
    shell({ viewer: seen });
    expect(trigger().getAttribute("aria-label")).toBe("Rosa Diaz, Member, account menu");
    expect(worn()).toEqual([["Member", false]]);
    expect(document.querySelector(".twc-flag--solid")).toBeNull();
    cleanup();
    shell({ number: null });
    expect(trigger().getAttribute("aria-label")).toBe("Rosa Diaz, account menu");
    expect(worn()).toEqual([]);
  });

  it("is a solid flag: paper on ink, the pair the ink chips and pills already clear AA with", () => {
    const flag = css("src/ui/chip.css");
    expect(flag).toMatch(/\.twc-flag--solid \{ border: 1px solid var\(--color-sb-ink\); background: var\(--color-sb-ink\); color: var\(--color-sb-paper\);/);
    expect(flag).toMatch(/@media \(forced-colors: active\) \{[^}]*\.twc-flag--solid/);
  });
});
