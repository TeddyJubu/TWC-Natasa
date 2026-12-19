// @vitest-environment jsdom
// The visitor's directory (DESIGN.md "Member directory"): the directory is for members, so a visitor gets the page's
// head, both ways in and nobody's name (owner's answer, 2026-12-19). Which page /directory is, from the session, is
// src/app/router/directory-session.test.tsx.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@/features/roster/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/lexicon/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { rememberPreview } from "@/app/site-preview";
import { VisitorDirectory } from "@/features/directory/VisitorDirectory";
import { fake } from "@/test/fake-fns";

afterEach(() => { cleanup(); fake.reset(); rememberPreview(undefined); });

const VISITOR: [unknown[], unknown] = [["viewer"], { signedIn: false, member: false, admin: false }];
// An invented name, in the cache as the home page's bands leave the roster during the preview.
const ROSTER: [unknown[], unknown] = [["roster"], { leads: {}, members: [{ name: "Cleo Sample", hood: "Williamsburg", constellation: "NB", photo: "/media/roster/cleo.webp", role: "Potter" }] }];
const main = () => screen.getByRole("main");

describe("the visitor's directory", () => {
  it("draws the head, the way in, the invite and the Star dictionary", () => {
    renderWithQueries(<VisitorDirectory />, [VISITOR]);
    expect([...main().children].map((el) => el.className)).toEqual(["twc-phd", "twc-sec twc-sec--tight", "twc-invite", "twc-dict"]);
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Women-owned, nearby"]);
    expect(main().querySelector(".twc-phd")!.textContent).toBe("Directory & mapWomen-owned, nearbyThe women of the Collective, across Brooklyn, Queens and Manhattan.");
    expect(screen.getByRole("heading", { level: 2, name: "The directory is for members" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Log in to access the directory" }).getAttribute("href")).toBe("/auth?next=%2Fdirectory");
    const invite = screen.getByRole("region", { name: "Want to be listed in the Collective Directory?" });
    expect(within(invite).getByRole("link", { name: "Apply for membership" }).getAttribute("href")).toBe("/join");
  });

  it.each([["on", true], ["lifted", false]])("names no member and asks for none, with the preview's PIN %s, even when the roster is in the cache", (_pin, preview) => {
    rememberPreview(preview);
    renderWithQueries(<VisitorDirectory />, [VISITOR, ROSTER]);
    expect(main().textContent).not.toMatch(/Cleo Sample|Potter/);
    expect(main().querySelector("img[src^='/media/'], [role=searchbox], .dmap, .dir-grid")).toBeNull();
    expect([...main().querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["/auth?next=%2Fdirectory", "/join"]);
    expect(fake.calls.filter(([name]) => name === "rosterFn" || name === "lexiconDirectoryFn")).toEqual([]);
  });
});
