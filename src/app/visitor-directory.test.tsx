// @vitest-environment jsdom
// The visitor's directory (DESIGN.md "Member directory"): the full directory and its map are for members, so a visitor
// gets the page's head, both ways in and, since 2026-12-21 (owner's ask: "add only 6, then say log in to see the full
// list and the map"), up to six members who said yes: names and portraits, drawn anew on every visit. Which page
// /directory is, from the session, is src/app/router/directory-session.test.tsx; the draw itself is
// src/features/directory/preview.server.test.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { renderWithQueries } from "@/test/dom";

vi.mock("@/features/directory/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/roster/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/lexicon/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { rememberPinless, rememberPreview } from "@/app/site-preview";
import { VisitorDirectory } from "@/features/directory/VisitorDirectory";
import { fake } from "@/test/fake-fns";

afterEach(() => { cleanup(); fake.reset(); rememberPreview(undefined); rememberPinless(undefined); });

const VISITOR: [unknown[], unknown] = [["viewer"], { signedIn: false, member: false, admin: false }];
// Invented names. The roster in the cache stands for the home page's bands during the preview: the directory never reads it.
const ROSTER: [unknown[], unknown] = [["roster"], { leads: {}, members: [{ name: "Cleo Sample", hood: "Williamsburg", constellation: "NB", photo: "/media/roster/cleo.webp", role: "Potter" }] }];
const MEMBERS = [{ name: "Ada Example", photo: "/media/avatars/11111111-1111-4111-8111-111111111111/avatar-1.webp" }, { name: "Bea Imagined" }, { name: "Cy Testwell", photo: "/media/avatars/22222222-2222-4222-8222-222222222222/avatar-2.webp" }];
const main = () => screen.getByRole("main");
const preview = () => fake.calls.filter(([name]) => name === "directoryPreviewFn");
const login = () => screen.getByRole("link", { name: "Log in to see the full list and the map" });

describe("the visitor's directory", () => {
  it("draws the head, the way in, the invite and the Star dictionary when no member has said yes", async () => {
    fake.results.push({ members: [] });
    renderWithQueries(<VisitorDirectory />, [VISITOR]);
    await waitFor(() => expect(preview()).toHaveLength(1));
    expect([...main().children].map((el) => el.className)).toEqual(["twc-phd", "twc-sec twc-sec--tight", "twc-invite", "twc-dict"]);
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Women-owned, nearby"]);
    expect(main().querySelector(".twc-phd")!.textContent).toBe("Directory & mapWomen-owned, nearbyThe women of the Collective, across Brooklyn, Queens and Manhattan.");
    expect(screen.getByRole("heading", { level: 2, name: "The directory is for members" })).toBeTruthy();
    expect(login().getAttribute("href")).toBe("/auth?next=%2Fdirectory");
    const invite = screen.getByRole("region", { name: "Want to be listed in the Collective Directory?" });
    expect(within(invite).getByRole("link", { name: "Apply for membership" }).getAttribute("href")).toBe("/join");
    // Nobody to show: never an empty grid, a heading with nothing under it, or a gap. (The Star dictionary's
    // seals and symbols are decorative pictures of the page's own, and are not members.)
    expect(main().querySelector(".dir-preview, .dir-people, .dcard, img:not(.twc-dict__seal)")).toBeNull();
    expect(screen.queryByRole("heading", { name: /our members/i })).toBeNull();
  });

  it("shows the members who said yes, a name over a portrait or her initials, and then the way to the full list and the map", async () => {
    fake.results.push({ members: MEMBERS });
    renderWithQueries(<VisitorDirectory />, [VISITOR]);
    const list = await screen.findByRole("list");
    expect(screen.getByRole("heading", { level: 2, name: "A few of our members" })).toBeTruthy();
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Ada Example", "BIBea Imagined", "Cy Testwell"]);
    expect([...list.querySelectorAll("img")].map((img) => [img.getAttribute("src"), img.getAttribute("alt")])).toEqual([[MEMBERS[0].photo, ""], [MEMBERS[2].photo, ""]]);
    expect(list.querySelectorAll(".dcard-mono")).toHaveLength(1);
    // The members come first, then the one way in.
    expect(list.compareDocumentPosition(login()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Names and portraits only: no link to a profile, nothing to search or filter, no map, no count.
    expect([...main().querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["/auth?next=%2Fdirectory", "/join"]);
    expect(main().querySelector("[role=searchbox], .dmap, .dir-bar, .dcard-view, .dcard-where, .dcard-job")).toBeNull();
    expect(main().textContent).not.toMatch(/Cleo Sample|Potter|Williamsburg/);
  });

  it("shows no more than the six the server sends, in the order it drew them", async () => {
    const six = ["Ana", "Bo", "Cat", "Dee", "Eve", "Fay"].map((name) => ({ name: `${name} Sample` }));
    fake.results.push({ members: six });
    renderWithQueries(<VisitorDirectory />, [VISITOR]);
    expect((await screen.findAllByRole("listitem")).map((li) => li.textContent?.replace(/^[A-Z]{2}/, ""))).toEqual(six.map((m) => m.name));
  });

  it.each([["on", true], ["lifted", false]])("reads the same with the preview's PIN %s, and never asks for the roster or the members' directory", async (_pin, preview_) => {
    rememberPreview(preview_);
    fake.results.push({ members: MEMBERS });
    renderWithQueries(<VisitorDirectory />, [VISITOR, ROSTER]);
    await screen.findByRole("list");
    expect(main().textContent).not.toMatch(/Cleo Sample|Potter/);
    expect(main().querySelector("img[src^='/media/roster/']")).toBeNull();
    expect(fake.calls.filter(([name]) => name === "rosterFn" || name === "lexiconDirectoryFn")).toEqual([]);
    expect(preview()).toHaveLength(1);
  });

  it("is a new draw on every visit, never the last visitor's or the last visit's answer", async () => {
    fake.results.push({ members: [MEMBERS[0]] }, { members: [MEMBERS[2]] });
    const first = renderWithQueries(<VisitorDirectory />, [VISITOR]);
    await screen.findByText("Ada Example");
    first.unmount();
    renderWithQueries(<VisitorDirectory />, [VISITOR]);
    await screen.findByText("Cy Testwell");
    expect(screen.queryByText("Ada Example")).toBeNull();
    expect(preview()).toHaveLength(2);
  });

  it("asks again when the same page mounts again in the same cache, as a visitor coming back to it does", async () => {
    fake.results.push({ members: [MEMBERS[0]] }, { members: [MEMBERS[2]] });
    const { queryClient, unmount } = renderWithQueries(<VisitorDirectory />, [VISITOR]);
    await screen.findByText("Ada Example");
    unmount();
    render(<QueryClientProvider client={queryClient}><VisitorDirectory /></QueryClientProvider>);
    await screen.findByText("Cy Testwell");
    expect(preview()).toHaveLength(2);
  });

  it("keeps the way in and the invite, and shows no error or Try again, when the members can't be read", async () => {
    fake.results.push(new Error("offline"));
    renderWithQueries(<VisitorDirectory />, [VISITOR]);
    await waitFor(() => expect(preview()).toHaveLength(1));
    expect(login()).toBeTruthy();
    expect(screen.getByRole("region", { name: "Want to be listed in the Collective Directory?" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /try again/i })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(main().querySelector(".dir-preview, .dir-people")).toBeNull();
  });

  it("never asks, and shows nobody, on the open home's side of the PIN (a visitor without it)", async () => {
    rememberPinless(true);
    fake.results.push({ members: MEMBERS });
    renderWithQueries(<VisitorDirectory />, [VISITOR]);
    await waitFor(() => expect(login()).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 50)); // an absence has nothing to wait on
    expect(preview()).toEqual([]);
    expect(main().textContent).not.toMatch(/Ada Example|Cy Testwell/);
    expect(main().querySelector(".dir-preview, .dir-people, img:not(.twc-dict__seal)")).toBeNull();
  });
});
