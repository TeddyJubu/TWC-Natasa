// @vitest-environment jsdom
// The member pages' frame (UX audit follow-ups, 2026-12-16). /account/notifications and /account/billing take the page's
// width as the other member pages do: at 834px their 62ch section stopped its rule and rows about 280px short of the
// right. The section's rule runs the width; the rows inside keep Account settings' (max-w-3xl, 768px); a paragraph keeps
// a reading measure. And a short page's white footer meets the window's foot, and comes only once main has (NEW-2, NEW-3).
import { readdirSync, readFileSync } from "node:fs";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { fake } from "@/test/fake-fns";
import { renderWithQueries } from "@/test/dom";

vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/notifications/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/weekly/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/billing/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { AirShell } from "@/features/account/AirShell";
import { Route as Notifications } from "@/routes/_authenticated/account_.notifications";
import { Route as Billing } from "@/routes/_authenticated/account_.billing";

const user = { user: { id: "u1", name: "Ana", email: "u1@x.test" } } as never;
vi.spyOn(Notifications, "useRouteContext").mockReturnValue(user);
vi.spyOn(Billing, "useRouteContext").mockReturnValue(user);

const seed: [unknown[], unknown][] = [
  [["viewer"], { signedIn: true, member: false, admin: false }],
  [["profile", "u1"], { profile: { full_name: "Ana", status: "pending", catalogue_number: null }, avatarUrl: undefined, hasApplication: true }],
  [["notifications", "prefs"], { member: false, groups: [], admin: null, newsletter: "none" }],
  [["billing", "u1"], { enabled: false }],
];

afterEach(() => { cleanup(); fake.reset(); });

describe("the account's own pages", () => {
  it.each([["/account/notifications", Notifications], ["/account/billing", Billing]] as const)("%s: a full-width rule over rows of Account settings' width", (_path, route) => {
    const Page = route.options.component as React.ComponentType;
    renderWithQueries(<Page />, seed);
    const section = screen.getByRole("main").querySelector<HTMLElement>(":scope > .air-sec")!;
    expect(section.className).not.toMatch(/max-w/);
    expect(section.firstElementChild!.className).toMatch(/\bmax-w-3xl\b/);
    expect(screen.getByRole("link", { name: "Back to your account" }).closest(".max-w-3xl")).toBe(section.firstElementChild);
  });

  it("keeps the notifications page's sentences to a reading measure inside the wider rows", async () => {
    const Page = Notifications.options.component as React.ComponentType;
    renderWithQueries(<Page />, seed);
    const sentence = await screen.findByText(/^Until you’re a member/);
    expect(sentence.className).toMatch(/\bmax-w-\[65ch\]/);
    expect(screen.getByText(/^You aren’t on the club’s newsletter list/).className).toMatch(/\bmax-w-\[65ch\]/);
  });
});

describe("a short member page", () => {
  // The production re-check of NEW-3: a column a screen tall plus a screen-tall main on the locked pages put the footer
  // a header's height below the fold, under 730px of ground. Now the frame alone fills the window, so on a short page
  // the footer's foot meets the window's, and no main adds a height; the footer waits while the page does.
  it("is a column at least the window's height whose main takes the room left", () => {
    const { container } = renderWithQueries(<AirShell page="/directory" admin={false} name="Ana" catalogueNumber={null}><main id="main" /></AirShell>, seed);
    const frame = container.querySelector<HTMLElement>(".air")!;
    // The rule finds the frame by its footer as a direct child, and main beside it.
    expect(frame.querySelector(":scope > footer.twc-footer")).toBeTruthy();
    expect(frame.querySelector(":scope > main")).toBe(screen.getByRole("main"));
    expect(frame.className).not.toMatch(/\bmin-h-/);
    expect(frame.classList.contains("air-unsettled")).toBe(false);
    const css = readFileSync(`${process.cwd()}/src/app/twc-app.css`, "utf8");
    expect(css).toContain(".air:has(> .twc-footer) { display: flex; flex-direction: column; min-height: 100dvh; }");
    expect(css).toContain(".air:has(> .twc-footer) > main { flex: 1 0 auto; }");
    // AppPage's own 100vh minimum stands down round it: behind a phone's browser bars 100vh is taller than the window
    // (100dvh) and left ground under the footer.
    expect(readFileSync(`${process.cwd()}/src/app/layout/AppLayout.tsx`, "utf8")).toContain('"twc-page min-h-screen overflow-x-clip has-[>.air>.twc-footer]:min-h-0"');
  });

  // In view under a loading line, the footer was pushed down by whatever came: 0.3 to 0.6 on an approved member's feed,
  // directory and rooms with this frame (FEED-CLS). Not drawn while the page waits, it comes in once, where it stays.
  it("draws no footer while the page waits (with JavaScript; MemberFrame keeps it without)", () => {
    const { container } = renderWithQueries(<AirShell page="/directory" waiting admin={false} name="Ana" catalogueNumber={null}><main id="main" /></AirShell>, seed);
    const frame = container.querySelector<HTMLElement>(".air")!;
    expect(frame.classList.contains("air-unsettled")).toBe(true);
    expect(frame.querySelector(":scope > footer.twc-footer")).toBeTruthy(); // still there, for the frame's rule
    const css = readFileSync(`${process.cwd()}/src/app/twc-app.css`, "utf8");
    expect(css).toContain("@media (scripting: enabled) { .air-unsettled > :is(.twc-dict, .twc-footer) { display: none; } }");
    expect(readFileSync(`${process.cwd()}/src/features/account/MemberFrame.tsx`, "utf8")).toContain('className="app-ground air air-unsettled"');
  });

  // Another month or another room makes the page wait again: the footer, once drawn, stays rather than leave and come back.
  it("keeps the footer once drawn, whatever the page waits for next", () => {
    const shell = (waiting: boolean) => <AirShell page="/calendar" waiting={waiting} admin={false} name="Ana" catalogueNumber={null}><main id="main" /></AirShell>;
    const { container, rerender, queryClient } = renderWithQueries(shell(true), seed);
    const again = (waiting: boolean) => rerender(<QueryClientProvider client={queryClient}>{shell(waiting)}</QueryClientProvider>);
    const frame = () => container.querySelector<HTMLElement>(".air")!;
    expect(frame().classList.contains("air-unsettled")).toBe(true);
    again(false);
    expect(frame().classList.contains("air-unsettled")).toBe(false);
    again(true);
    expect(frame().classList.contains("air-unsettled")).toBe(false);
  });

  it("gives no member page's main, nor the loading frame's, a screen-tall height of its own", () => {
    const root = process.cwd();
    const files = [
      ...readdirSync(`${root}/src/routes/_authenticated`).filter((f) => f.endsWith(".tsx")).map((f) => `src/routes/_authenticated/${f}`),
      "src/features/directory/MemberDirectory.tsx", "src/features/account/MemberFrame.tsx", "src/features/account/AirShell.tsx", "src/app/layout/MemberNotFound.tsx", "src/routes/members_.$slug.tsx",
    ];
    const tall = /\bmin-h-(svh|dvh|lvh|screen|\[100)/;
    const mains: string[] = [];
    for (const file of files) {
      for (const line of readFileSync(`${root}/${file}`, "utf8").split("\n")) if (/<main\b/.test(line)) mains.push(`${file}: ${line.trim()}`);
    }
    // The pages that swap a loading line in main (UX audit NEW-2) are among them.
    for (const page of ["features/directory/MemberDirectory", ...["zoom", "my-articles", "rooms", "feed", "calendar", "account_.notifications"].map((p) => `routes/_authenticated/${p}`)]) {
      expect(mains.some((m) => m.startsWith(`src/${page}.tsx`)), page).toBe(true);
    }
    // /account's "Profile not found" is a screen of its own, with no frame or footer: the one exception.
    expect(mains.filter((m) => tall.test(m) && !m.includes("place-items-center"))).toEqual([]);
    // The frames leave their height to the stylesheet (the admin pages' ground in MemberFrame excepted: no footer there).
    expect(readFileSync(`${root}/src/features/account/AirShell.tsx`, "utf8")).not.toMatch(/air min-h-screen/);
    expect(readFileSync(`${root}/src/features/account/MemberFrame.tsx`, "utf8").match(/air min-h-screen/g)).toHaveLength(1);
  });

  it("each page that swaps a loading line for what it shows tells the frame it is waiting", () => {
    for (const page of ["features/directory/MemberDirectory", ...["zoom", "my-articles", "rooms", "feed", "calendar", "account_.notifications", "account_.billing"].map((p) => `routes/_authenticated/${p}`)]) {
      expect(readFileSync(`${process.cwd()}/src/${page}.tsx`, "utf8"), page).toMatch(/<AirShell\s[^>]*\bwaiting=\{/);
    }
  });
});
