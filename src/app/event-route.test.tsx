// @vitest-environment jsdom
// One event's page (/events/<slug>): its schema.org Event for search, who is looking asked in the loader (so the
// server's HTML holds the right RSVP panel), and the place linked to a map search.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen, within } from "@testing-library/react";
import { paragraph, renderWithQueries } from "@/test/dom";

vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/events/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
const { bringGuest } = vi.hoisted(() => ({ bringGuest: vi.fn() }));
vi.mock("@/features/guest-invites/fns", async (orig) => ({ ...(await orig<object>()), bringGuestFn: bringGuest }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { fake } from "@/test/fake-fns";
import { Route, type EventPageData } from "@/routes/events_.$slug";
import { calEventQuery } from "@/features/cal/queries";
import type { CalEventDetail } from "@/features/cal/types";
import { rememberSiteUrl } from "@/app/site-url";

afterEach(() => rememberSiteUrl(undefined)); // the origin the router hands a page (APP_URL), set per test

const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const detail = (over: Partial<CalEventDetail> = {}): CalEventDetail => ({
  uid: "e1", slug: "supper", title: "Supper club", description: "Long table.", category: "Supper", coverImageUrl: null, startTime: future(3),
  endTime: future(4), timeZone: "America/New_York", location: "Sunnyside Bakery, 41-10 Queens Blvd", capacity: 10, status: "SCHEDULED",
  host: { name: "Host", username: "twc" }, goingCount: 1, maybeCount: 0, spotsLeft: 9, attendees: [], unlisted: false, membersOnly: false, ...over,
});
const signedOut = { signedIn: false, member: false, admin: false, declined: false };

let loaderData: EventPageData;
beforeEach(() => {
  vi.spyOn(Route, "useParams").mockImplementation(() => ({ slug: "supper" }) as never);
  vi.spyOn(Route, "useSearch").mockImplementation(() => ({}) as never);
  vi.spyOn(Route, "useLoaderData").mockImplementation(() => loaderData as never);
});
afterEach(() => { cleanup(); fake.reset(); vi.unstubAllEnvs(); });
const Page = Route.options.component as React.ComponentType;
type Head = { meta: Record<string, string>[]; scripts?: { children: string }[] };
const head = (data: EventPageData) => (Route.options.head as (c: unknown) => Head)({ loaderData: data, params: { slug: "supper" } });

describe("/events/<slug>", () => {
  it("marks up a listed event as a schema.org Event, escaped, and never an unlisted one", () => {
    rememberSiteUrl("https://example.com");
    const listed = head({ event: detail({ title: "Supper </script>" }), viewer: null });
    expect(listed.scripts![0].children).not.toContain("<");
    const graph = JSON.parse(listed.scripts![0].children)["@graph"];
    expect(graph[1]).toMatchObject({ "@type": "Event", name: "Supper </script>", url: "https://example.com/events/supper", eventStatus: "https://schema.org/EventScheduled" });
    const hidden = head({ event: detail({ unlisted: true }), viewer: null });
    expect(hidden.scripts ?? []).toEqual([]);
    expect(hidden.meta).toContainEqual({ name: "robots", content: "noindex" });
  });

  it("marks a members-only event and keeps it out of search", () => {
    rememberSiteUrl("https://club.test");
    loaderData = { event: detail({ unlisted: true, membersOnly: true }), viewer: { ...signedOut, signedIn: true, member: true } };
    expect(head(loaderData).meta).toContainEqual({ name: "robots", content: "noindex" });
    expect(head(loaderData).scripts).toEqual([]);
    renderWithQueries(<Page />);
    expect(screen.getByText("Members only")).toBeTruthy();
  });

  it("never keeps a members-only event as the page's starting data, so signing out can't bring it back", async () => {
    loaderData = { event: detail({ unlisted: true, membersOnly: true }), viewer: { ...signedOut, signedIn: true, member: true } };
    fake.results = Array.from({ length: 6 }, () => new Error("That event wasn’t found."));
    const { queryClient } = renderWithQueries(<Page />);
    expect(screen.getByRole("heading", { level: 1, name: "Supper club" })).toBeTruthy(); // the loader's answer still draws at once
    await queryClient.resetQueries({ queryKey: ["cal", "event"] }).catch(() => undefined);
    expect(queryClient.getQueryData(["cal", "event", "supper", null])).toBeUndefined();
  });

  it("tells browsers not to keep a members-only event's page, and leaves the others alone", () => {
    const headers = Route.options.headers as (c: unknown) => Record<string, string> | undefined;
    expect(headers({ loaderData: { event: detail({ unlisted: true, membersOnly: true }), viewer: null } })).toEqual({ "Cache-Control": "private, no-store" });
    expect(headers({ loaderData: { event: detail(), viewer: null } }) ?? {}).toEqual({});
    expect(headers({ loaderData: undefined }) ?? {}).toEqual({});
  });

  it("an old copy of a members-only page shows nothing once the server says it isn't there", async () => {
    loaderData = { event: detail({ unlisted: true, membersOnly: true }), viewer: { ...signedOut, signedIn: true, member: true } };
    fake.results = Array.from({ length: 6 }, () => new Error("That event wasn’t found."));
    const { container } = renderWithQueries(<Page />);
    await screen.findByRole("heading", { level: 1, name: /couldn’t find that page/ });
    expect(container.textContent).not.toContain("Supper club");
  });

  it("takes \"not found\" at once, so an internal event leaves the screen without waiting for retries; an outage says so at once too", () => {
    expect(calEventQuery("supper").retry).toBe(false);
  });

  it("asks who is looking in the loader, and a failed check is the guest form, not a broken page", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["cal", "event", "supper", null], detail());
    fake.results = [{ signedIn: true, member: true, admin: false, declined: false }];
    const load = Route.options.loader as (c: unknown) => Promise<EventPageData>;
    const data = await load({ context: { queryClient }, params: { slug: "supper" }, deps: {} });
    expect(data.viewer).toMatchObject({ member: true });
    expect(data.event?.uid).toBe("e1");
    const failing = new QueryClient();
    failing.setQueryData(["cal", "event", "supper", null], detail());
    fake.results = [new Error("down")];
    expect((await load({ context: { queryClient: failing }, params: { slug: "supper" }, deps: {} })).viewer).toBeNull();
  });

  it("Cal down: the loader's outcome is a failed event, not an error page (audit A-32)", async () => {
    const failing = new QueryClient();
    fake.results = [{ signedIn: false, member: false, admin: false, declined: false }, new Error("The calendar isn’t responding.")];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const load = Route.options.loader as (c: unknown) => Promise<EventPageData>;
    loaderData = await load({ context: { queryClient: failing }, params: { slug: "supper" }, deps: {} });
    expect(loaderData.event).toBeNull();
    warn.mockRestore();
    // The server's HTML and its 503 are the built suite's (test-built/server.test.ts): only there does a query not fetch.
  });

  it("signing out on an open event page never draws the member's panel again, even if the check then fails (audit A-72)", async () => {
    loaderData = { event: detail(), viewer: { ...signedOut, signedIn: true, member: true } };
    fake.results = [{ ...signedOut, signedIn: true, member: true }];
    const { queryClient, rerender } = renderWithQueries(<Page />);
    expect(screen.queryByLabelText(/Your name/)).toBeNull(); // a member answers as herself
    // The sign-out resets who is looking; the check fails, and the loader, run again, finds no one.
    fake.results = [new Error("down")];
    await queryClient.resetQueries({ queryKey: ["viewer"] }).catch(() => undefined);
    loaderData = { event: detail(), viewer: null };
    rerender(<QueryClientProvider client={queryClient}><Page /></QueryClientProvider>);
    expect(await screen.findByLabelText(/Your name/)).toBeTruthy();
  });

  it("a failed check after a sign-out draws the guest form, even before the loader runs again (audit A-72)", async () => {
    loaderData = { event: detail(), viewer: { ...signedOut, signedIn: true, member: true } };
    fake.results = [{ ...signedOut, signedIn: true, member: true }];
    const { queryClient } = renderWithQueries(<Page />);
    expect(screen.queryByLabelText(/Your name/)).toBeNull();
    fake.results = [new Error("down")];
    await queryClient.resetQueries({ queryKey: ["viewer"] }).catch(() => undefined);
    expect(await screen.findByLabelText(/Your name/)).toBeTruthy();
  });

  it("renders the loader's panel at once: a signed-out visitor gets the form and the members' way in, no Loading…", () => {
    loaderData = { event: detail(), viewer: signedOut };
    renderWithQueries(<Page />);
    expect(screen.queryByText("Loading…")).toBeNull();
    expect(screen.getByLabelText(/Your name/)).toBeTruthy();
    const panel = within(screen.getByRole("complementary", { name: "Are you coming?" }));
    expect(panel.getByRole("link", { name: "Log in" }).getAttribute("href")).toBe("/auth?next=%2Fevents%2Fsupper"); // back here after (A-51)
  });

  it("links a physical place to a map search in a new tab", () => {
    loaderData = { event: detail(), viewer: signedOut };
    renderWithQueries(<Page />);
    const map = screen.getByRole("link", { name: /Sunnyside Bakery.*\(opens map\)/ });
    expect(map.getAttribute("href")).toBe("https://www.google.com/maps/search/?api=1&query=Sunnyside%20Bakery%2C%2041-10%20Queens%20Blvd");
    expect(map.getAttribute("target")).toBe("_blank");
    expect(map.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("leaves an online place as text, and a web address is its own link", () => {
    loaderData = { event: detail({ location: "Zoom" }), viewer: { ...signedOut, signedIn: true, member: true } };
    const { unmount } = renderWithQueries(<Page />);
    expect(screen.getByText("Zoom").closest("a")).toBeNull();
    unmount();
    // A web address reaches the page only for a member or admin (the server sends a visitor "Online").
    loaderData = { event: detail({ location: "https://example.org/room" }), viewer: { ...signedOut, signedIn: true, member: true } };
    renderWithQueries(<Page />);
    const link = screen.getByRole("link", { name: /example\.org\/room/ });
    expect(link.getAttribute("href")).toBe("https://example.org/room");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("marks an online event as online in its schema.org data, without the call's link, whoever is looking", () => {
    rememberSiteUrl("https://example.com");
    const member = { ...signedOut, signedIn: true, member: true };
    for (const [location, viewer] of [["Online", signedOut], ["https://zoom.us/j/5550001111", member]] as const) {
      const made = head({ event: detail({ location }), viewer });
      const ld = JSON.parse(made.scripts![0].children)["@graph"][1];
      expect(ld.eventAttendanceMode).toBe("https://schema.org/OnlineEventAttendanceMode");
      expect(ld.location).toEqual({ "@type": "VirtualLocation", url: "https://example.com/events/supper" });
      expect(JSON.stringify(made)).not.toContain("zoom.us");
    }
    const inPerson = JSON.parse(head({ event: detail(), viewer: signedOut }).scripts![0].children)["@graph"][1];
    expect(inPerson.eventAttendanceMode).toBe("https://schema.org/OfflineEventAttendanceMode");
    expect(inPerson.location).toMatchObject({ "@type": "Place", name: "Sunnyside Bakery, 41-10 Queens Blvd" });
  });

  it("never keeps a member's copy with a call's link as the page's starting data, so signing out can't bring it back", async () => {
    const ZOOM = "https://zoom.us/j/5550001111";
    loaderData = { event: detail({ location: ZOOM }), viewer: { ...signedOut, signedIn: true, member: true } };
    fake.results = Array.from({ length: 6 }, () => new Error("That event wasn’t found."));
    const { queryClient } = renderWithQueries(<Page />);
    expect(screen.getByRole("link", { name: /zoom\.us/ })).toBeTruthy(); // the loader's answer still draws at once, for her
    await queryClient.resetQueries({ queryKey: ["cal", "event"] }).catch(() => undefined);
    expect(queryClient.getQueryData(["cal", "event", "supper", null])).toBeUndefined();
  });

  it("someone who isn't a member or admin is never drawn a link, whatever copy of the event is on hand", () => {
    loaderData = { event: detail({ location: "https://zoom.us/j/5550001111" }), viewer: signedOut };
    const { container } = renderWithQueries(<Page />);
    expect(within(document.querySelector<HTMLElement>(".twc-phd")!).getByText("Online")).toBeTruthy();
    expect(container.innerHTML).not.toContain("zoom.us");
  });

  it("tells browsers not to keep a member's copy of an online event's page, which holds the call's link", () => {
    const headers = Route.options.headers as (c: unknown) => Record<string, string> | undefined;
    const member = { ...signedOut, signedIn: true, member: true };
    const admin = { ...signedOut, signedIn: true, admin: true };
    for (const viewer of [member, admin]) {
      expect(headers({ loaderData: { event: detail({ location: "https://zoom.us/j/1" }), viewer } })).toEqual({ "Cache-Control": "private, no-store" });
    }
    // The check of who is looking failed, but the event still holds the link: not kept either.
    expect(headers({ loaderData: { event: detail({ location: "https://zoom.us/j/1" }), viewer: null } })).toEqual({ "Cache-Control": "private, no-store" });
    expect(headers({ loaderData: { event: detail({ location: "Online" }), viewer: signedOut } }) ?? {}).toEqual({});
    expect(headers({ loaderData: { event: detail(), viewer: member } }) ?? {}).toEqual({});
  });

  it("puts the date, the place and the early RSVP button in the title band, once each", () => {
    loaderData = { event: detail(), viewer: signedOut };
    renderWithQueries(<Page />);
    const band = within(document.querySelector<HTMLElement>(".twc-phd")!);
    expect(band.getByRole("heading", { level: 1, name: "Supper club" })).toBeTruthy();
    expect(document.querySelector(".twc-phd time")!.getAttribute("datetime")).toBe(loaderData.event!.startTime);
    expect(document.querySelectorAll("main time")).toHaveLength(1);
    expect(band.getByRole("link", { name: /Sunnyside Bakery/ })).toBeTruthy();
    expect(band.getByRole("button", { name: "RSVP" })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /Sunnyside Bakery/ })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "RSVP" })).toHaveLength(1);
  });

  it("a cancelled event doesn't ask who is coming or count who is going", () => {
    loaderData = { event: detail({ status: "CANCELLED", goingCount: 0 }), viewer: signedOut };
    renderWithQueries(<Page />);
    expect(screen.getByRole("complementary", { name: "Cancelled" })).toBeTruthy();
    expect(screen.queryByText("Are you coming?")).toBeNull();
    expect(screen.queryByText(/\bgoing\b/)).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByRole("button", { name: "RSVP" })).toBeNull();
  });

  it("says nothing about numbers it doesn't have when RSVPs are elsewhere", () => {
    loaderData = { event: detail({ capacity: null, spotsLeft: null, goingCount: 0, rsvp: { place: "partiful", url: "https://partiful.com/e/abc", lumaId: null } }), viewer: signedOut };
    renderWithQueries(<Page />);
    expect(screen.getByRole("link", { name: /^RSVP on Partiful/ })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\d+ going/);
    expect(within(screen.getByRole("complementary", { name: "Are you coming?" })).queryByRole("link", { name: "Log in" })).toBeNull();
  });

  it("offers Bring a guest under the answer to a signed-in reader, as the server words it, and never asks for a visitor (SYE-70)", async () => {
    bringGuest.mockReset().mockResolvedValue({ state: "locked", locked: "Bring a guest comes with Member. Become a Member." });
    loaderData = { event: detail(), viewer: signedOut };
    renderWithQueries(<Page />);
    expect(screen.queryByRole("heading", { name: "Bring a guest" })).toBeNull();
    expect(bringGuest).not.toHaveBeenCalled();
    cleanup();

    loaderData = { event: detail(), viewer: { ...signedOut, signedIn: true } };
    renderWithQueries(<Page />);
    expect(await screen.findByText(paragraph("Bring a guest comes with Member. Become a Member."))).toBeTruthy();
    expect(bringGuest).toHaveBeenCalledWith({ data: { eventUid: "e1" } });
    const panel = screen.getByRole("complementary", { name: "Are you coming?" });
    expect(panel.compareDocumentPosition(screen.getByRole("heading", { name: "Bring a guest" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("draws nothing when the server says it is off", async () => {
    bringGuest.mockReset().mockResolvedValue({ state: "off" });
    loaderData = { event: detail(), viewer: { ...signedOut, signedIn: true, member: true } };
    renderWithQueries(<Page />);
    await vi.waitFor(() => expect(bringGuest).toHaveBeenCalled());
    expect(screen.queryByRole("heading", { name: "Bring a guest" })).toBeNull();
  });
});
