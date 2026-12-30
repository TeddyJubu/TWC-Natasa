// @vitest-environment jsdom
// The open home (PIN_COMING_SOON=home) under the app's own router: a visitor without the PIN reads the real home page
// and /constellations, and the browser asks the server nothing of what the PIN keeps shut (the roster, the program), only
// who is looking, so no member, portrait or name reaches her. A PIN holder's same page asks as always.
import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeApp, openApp, quietConsole, server } from "@/test/app-router";
import { rememberPinless } from "@/app/site-preview";

vi.mock("@/features/roster/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/member-count/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));

const MEMBER = { name: "Zelda Testmember", constellation: "NB", hood: "Greenpoint", photo: "/media/roster/zelda-testmember.webp", founder: false, role: "Founder, Zelda Studio" };

beforeEach(() => {
  quietConsole();
  server.handle("rosterFn", () => ({ members: [MEMBER], leads: { NB: MEMBER.name } }));
  server.handle("viewerFn", () => ({ signedIn: true, member: true, admin: false, declined: false }));
  server.handle("calEventsFn", () => ({ events: [], total: 0, categories: [], host: null }));
  server.handle("openMemberCountFn", () => 42); // public: one number, no member
});
afterEach(async () => {
  await closeApp();
  rememberPinless(undefined);
});

const askedForMembers = () => server.count("rosterFn") + server.count("calEventsFn");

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
      // Each live band's star chart: hubs, route, names and legend only; no member's spark, count or name, and no
      // open seat on a live one. Each band opens and carries its Join link.
      const charts = [...document.querySelectorAll("svg.twc-starchart")];
      expect(charts).toHaveLength(5);
      for (const svg of charts) {
        expect(svg.querySelectorAll("path.sc-hub").length).toBeGreaterThan(2);
        expect(svg.querySelectorAll(".sc-mem, .sc-pick")).toHaveLength(0);
        expect(svg.textContent).not.toMatch(/\d+ members?/);
        expect(svg.getAttribute("aria-label")).not.toMatch(/members?$/);
        expect(svg.querySelectorAll(".sc-open")).toHaveLength(0);
      }
      for (const d of [...document.querySelectorAll("details.twc-cband")]) {
        expect(d.className).not.toContain("twc-cband--frozen");
        expect(d.querySelector(".twc-cband__st")!.textContent).toMatch(/^Live/);
        expect(d.querySelector("a")).toBeTruthy();
        expect(d.querySelector("svg.twc-starchart")).toBeTruthy();
        expect(d.querySelector(".twc-pf-card")).toBeNull();
      }
    });
  }

  it("a member signed in without the PIN has her Account link on it, and still no member's name", async () => {
    rememberPinless(true);
    await openApp("/");
    expect(await screen.findByRole("link", { name: "Account" })).toBeTruthy();
    expect(askedForMembers()).toBe(0);
    expect(document.body.textContent).not.toContain(MEMBER.name);
  });

  it("a PIN holder's home asks for the roster as always, and shows its members", async () => {
    rememberPinless(false);
    await openApp("/");
    expect(await screen.findAllByAltText(MEMBER.name)).toHaveLength(1); // her card in her band, and nowhere else
    expect(server.count("rosterFn")).toBeGreaterThan(0);
    const nb = document.querySelector("svg.twc-starchart")!;
    expect(nb.querySelectorAll("path.sc-mem")).toHaveLength(1);
    expect(nb.getAttribute("aria-label")).toBe("North Brooklyn constellation: Greenpoint, Williamsburg, Bushwick, 1 member");
  });
});
