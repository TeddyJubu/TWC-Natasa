// @vitest-environment jsdom
// /events/<slug>: the outage Try again, the title band's early RSVP button, Share, the calendar buttons after an
// RSVP, and the SPOTS_OPEN "RSVP as going" retry.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/events/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
const { bringGuest } = vi.hoisted(() => ({ bringGuest: vi.fn() }));
vi.mock("@/features/guest-invites/fns", async (orig) => ({ ...(await orig<object>()), bringGuestFn: bringGuest }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { fake } from "@/test/fake-fns";
import { Route, type EventPageData } from "@/routes/events_.$slug";
import type { CalEventDetail } from "@/features/cal/types";

const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const detail = (over: Partial<CalEventDetail> = {}): CalEventDetail => ({
  uid: "e1", slug: "supper", title: "Supper club", description: "Long table.", category: "Supper", coverImageUrl: null, startTime: future(3),
  endTime: future(4), timeZone: "America/New_York", location: "Sunnyside Bakery, 41-10 Queens Blvd", capacity: 10, status: "SCHEDULED",
  host: { name: "Host", username: "twc" }, goingCount: 1, maybeCount: 0, spotsLeft: 9, attendees: [], unlisted: false, membersOnly: false, ...over,
});
const signedOut = { signedIn: false, member: false, admin: false, declined: false };
const seed: [unknown[], unknown][] = [[["viewer"], signedOut]];

type Post = { url: string; body: Record<string, unknown> };
let posts: Post[] = [];
let replies: (Response | Error)[] = [];
let loaderData: EventPageData | undefined;
beforeEach(() => {
  posts = [];
  replies = [];
  loaderData = undefined;
  window.localStorage.clear();
  bringGuest.mockReset().mockResolvedValue({ state: "off" });
  // jsdom has no scrollIntoView; the early RSVP button scrolls the panel into view.
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(Route, "useParams").mockImplementation(() => ({ slug: "supper" }) as never);
  vi.spyOn(Route, "useSearch").mockImplementation(() => ({}) as never);
  vi.spyOn(Route, "useLoaderData").mockImplementation(() => loaderData as never);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    posts.push({ url, body: JSON.parse(String(init.body)) });
    const next = replies.shift()!;
    if (next instanceof Error) throw next;
    return next;
  }));
});
afterEach(() => {
  cleanup();
  fake.reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const Page = Route.options.component as React.ComponentType;
const renderPage = () => renderWithQueries(<Page />, seed);
const fill = () => {
  fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: "Rosa" } });
  fireEvent.change(screen.getByLabelText(/Email/), { target: { value: "rosa@x.test" } });
};
const saved = (status = "GOING") => Response.json({ uid: "r1", status, plusOnes: 0 });
const refused = (status: number, code: string, error = "Refused") => Response.json({ error, code }, { status });
const textOf = (blob: Blob) => new Promise<string>((done) => { const reader = new FileReader(); reader.onload = () => done(String(reader.result)); reader.readAsText(blob); });
const stamp = (iso: string) => new Date(Date.parse(iso)).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

describe("/events/<slug> gaps", () => {
  it("when Cal is down the page says so and Try again loads the event", async () => {
    fake.results = [new Error("The calendar isn’t responding."), detail()];
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Supper club" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("the title band's early RSVP button moves focus to the RSVP panel", () => {
    loaderData = { event: detail(), viewer: signedOut };
    renderPage();
    const band = within(document.querySelector<HTMLElement>(".twc-phd")!);
    fireEvent.click(band.getByRole("button", { name: "RSVP" }));
    expect(document.activeElement).toBe(screen.getByRole("complementary", { name: "Are you coming?" }));
  });

  it("the title band offers a member already going to a full event her answer, not the waitlist", async () => {
    loaderData = { event: detail({ capacity: 1, spotsLeft: 0, goingCount: 1 }), viewer: { ...signedOut, signedIn: true, member: true } };
    renderWithQueries(<Page />, [[["viewer"], { ...signedOut, signedIn: true, member: true }], [["rsvps", "event", detail().uid], { status: "GOING", plusOnes: 0, waitlisted: false }]]);
    const band = within(document.querySelector<HTMLElement>(".twc-phd")!);
    expect(await band.findByRole("button", { name: "Your answer" })).toBeTruthy();
    expect(band.queryByRole("button", { name: "Join the waitlist" })).toBeNull();
  });

  it("counts guests with a button either side, never past the ends, and sends the number", async () => {
    replies = [saved("GOING")];
    loaderData = { event: detail(), viewer: signedOut };
    renderPage();
    const box = screen.getByLabelText<HTMLInputElement>("Guests you’re bringing");
    const [fewer, more] = ["One fewer", "One more"].map((name) => screen.getByRole("button", { name }));
    expect(fewer.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(fewer);
    expect(box.value).toBe("0");
    for (let i = 0; i < Number(box.max) + 2; i++) fireEvent.click(more);
    expect(box.value).toBe(box.max);
    fireEvent.click(fewer);
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Send my RSVP" }));
    await screen.findByText("You’re going. See you there!", { selector: "p.font-display" });
    expect(posts[0].body.plusOnes).toBe(Number(box.max) - 1);
  });

  it("sets the description around the poster: its first line the caption, a titled part under a heading of its own", () => {
    loaderData = { event: detail({ coverSrc: "/media/covers/e1?v=1", description: `A Tree Grows in Brooklyn\n\n${"We read together and talk it over. ".repeat(12).trim()}\n\nWhere we meet\nNear 702 Grand Street.` }), viewer: signedOut };
    renderPage();
    expect(document.querySelector("figure figcaption")!.textContent).toBe("A Tree Grows in Brooklyn");
    expect(screen.getByRole("heading", { level: 2, name: "Where we meet" }).nextElementSibling!.textContent).toBe("Near 702 Grand Street.");
  });

  it("Share copies the event's link and says so", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
    loaderData = { event: detail(), viewer: signedOut };
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(await screen.findByText("Link copied")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/events/supper`);
  });

  it("after a Going RSVP, the .ics download and Google Calendar link carry the event", async () => {
    const blobs: Blob[] = [];
    const createObjectURL = vi.fn((b: Blob) => { blobs.push(b); return "blob:ics"; });
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const clicks: { download: string; href: string }[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push({ download: this.download, href: this.href });
    });
    replies = [saved("GOING")];
    // One event for the page and for the checks: each detail() reads the clock again.
    const event = detail();
    loaderData = { event, viewer: signedOut };
    renderPage();
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Send my RSVP" }));
    expect(await screen.findByText("You’re going. See you there!", { selector: "p.font-display" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add to calendar (.ics)" }));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const ics = await textOf(blobs[0]!);
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain(`DTSTART:${stamp(event.startTime)}`);
    expect(ics).toContain(`DTEND:${stamp(event.endTime)}`);
    expect(clicks).toEqual([{ download: "supper-club.ics", href: "blob:ics" }]);
    const google = screen.getByRole("link", { name: /^Google Calendar/ });
    const href = google.getAttribute("href")!;
    expect(href).toMatch(/^https:\/\/calendar\.google\.com\/calendar\/render\?/);
    expect(new URL(href).searchParams.get("dates")).toBe(`${stamp(event.startTime)}/${stamp(event.endTime)}`);
    expect(google.getAttribute("target")).toBe("_blank");
    click.mockRestore();
  });

  it("SPOTS_OPEN offers RSVP as going, which sends a Going answer", async () => {
    replies = [refused(409, "SPOTS_OPEN", "A spot just opened up."), saved("GOING")];
    loaderData = { event: detail(), viewer: signedOut };
    renderPage();
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Send my RSVP" }));
    fireEvent.click(await screen.findByRole("button", { name: "RSVP as going" }));
    expect(await screen.findByText("You’re going. See you there!", { selector: "p.font-display" })).toBeTruthy();
    expect(posts.map((p) => p.url)).toEqual(["/api/gatherings/e1/rsvp", "/api/gatherings/e1/rsvp"]);
    expect(posts.map((p) => p.body.status)).toEqual(["GOING", "GOING"]);
  });
});
