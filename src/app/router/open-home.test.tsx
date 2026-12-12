// @vitest-environment jsdom
// The open home (PIN_COMING_SOON=home) under the app's own router: a visitor without the PIN reads the real home page
// and /constellations, and the browser asks the server nothing they would ask (the roster, the program, who is looking),
// so no member, portrait or name reaches her. A PIN holder's same page asks as always.
import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeApp, openApp, quietConsole, server } from "@/test/app-router";
import { rememberPinless } from "@/app/site-preview";

vi.mock("@/features/roster/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));

const MEMBER = { name: "Zelda Testmember", constellation: "NB", hood: "Greenpoint", photo: "/media/roster/zelda-testmember.webp", founder: false, role: "Founder, Zelda Studio" };

beforeEach(() => {
  quietConsole();
  server.handle("rosterFn", () => ({ members: [MEMBER], leads: { NB: MEMBER.name } }));
  server.handle("viewerFn", () => ({ signedIn: true, member: true, admin: false, declined: false }));
  server.handle("calEventsFn", () => ({ events: [], total: 0, categories: [], host: null }));
});
afterEach(async () => {
  await closeApp();
  rememberPinless(undefined);
});

const askedForMembers = () => server.count("rosterFn") + server.count("viewerFn") + server.count("calEventsFn");

describe("the open home", () => {
  for (const path of ["/", "/constellations"]) {
    it(`${path}: a visitor without the PIN sees the page and no member, and nothing behind the PIN is asked`, async () => {
      rememberPinless(true);
      await openApp(path);
      expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(askedForMembers()).toBe(0);
      expect(document.body.textContent).not.toContain(MEMBER.name);
      expect(document.querySelector(`img[src="${MEMBER.photo}"]`)).toBeNull();
      expect(document.body.innerHTML).not.toContain("/media/roster/");
    });
  }

  it("a PIN holder's home asks for the roster as always, and shows its members", async () => {
    rememberPinless(false);
    await openApp("/");
    expect(await screen.findByText(MEMBER.name)).toBeTruthy();
    expect(server.count("rosterFn")).toBeGreaterThan(0);
  });
});
