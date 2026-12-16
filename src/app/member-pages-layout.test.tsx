// @vitest-environment jsdom
// The member pages' frame (UX audit follow-ups, 2026-12-16). /account/notifications and /account/billing take the page's
// width as the other member pages do: at 834px their 62ch section stopped its rule and rows about 280px short of the
// right. The section's rule runs the width; the rows inside keep Account settings' (max-w-3xl, 768px); a paragraph keeps
// a reading measure. And a short page's white footer meets the window's foot, with no ground under it (NEW-3).
import { readFileSync } from "node:fs";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen } from "@testing-library/react";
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
  it("is a column a screen tall whose main takes the room left, so the footer meets the window's foot", () => {
    const { container } = renderWithQueries(<AirShell page="/directory" admin={false} name="Ana" catalogueNumber={null}><main id="main" /></AirShell>, seed);
    const frame = container.querySelector<HTMLElement>(".air")!;
    expect(frame.className).toMatch(/\bmin-h-screen\b/);
    // The rule below finds the frame by its footer and its main as direct children.
    expect(frame.querySelector(":scope > footer.twc-footer")).toBeTruthy();
    expect(frame.querySelector(":scope > main")).toBe(screen.getByRole("main"));
    const css = readFileSync(`${process.cwd()}/src/app/twc-app.css`, "utf8");
    expect(css).toMatch(/\.air:has\(> \.twc-footer\) \{ display: flex; flex-direction: column; \}/);
    expect(css).toMatch(/\.air:has\(> \.twc-footer\) > main \{ flex: 1 0 auto; \}/);
  });
});
