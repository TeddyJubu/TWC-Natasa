// @vitest-environment jsdom
// A guest's own link, /rsvp#token=… (task E-15b): it shows her answer and, while she is coming, how to join; a change
// uses the link and says a new one is on its way; a used or wrong link says so.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import type { CalEvent, GuestRsvpView } from "@/features/cal/types";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route } from "@/routes/rsvp";

const Page = Route.options.component as React.ComponentType;
const fetchMock = vi.fn();
const ZOOM = "https://zoom.us/j/5550001111";
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const event: CalEvent = {
  uid: "evt1", slug: "money-talk", title: "Money talk", description: null, category: null, coverImageUrl: null, startTime: future(2), endTime: future(3),
  timeZone: "America/New_York", location: "Online", mode: "online", capacity: 10, status: "SCHEDULED", host: { name: "Host", username: "twc" },
  goingCount: 1, maybeCount: 0, spotsLeft: 9, attendees: [],
};
const view = (over: Partial<GuestRsvpView> = {}): GuestRsvpView => ({ event, business: null, membersOnly: false, rsvp: { name: "Vi", email: "vi@x.test", status: "GOING", plusOnes: 0 }, joinDetails: ZOOM, ...over });
const answer = (status: number, body: object) => fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
const sent = (n: number) => ({ url: fetchMock.mock.calls[n][0], body: JSON.parse(fetchMock.mock.calls[n][1].body as string) });
const meta = () => (Route.options.head as unknown as () => { meta: Record<string, string>[] })().meta;

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/rsvp#token=tok-123");
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("/rsvp", () => {
  it("is kept out of search", () => {
    expect(meta()).toContainEqual({ name: "robots", content: "noindex" });
  });

  it("reads her answer with the fragment's token, and shows how to join while she is coming", async () => {
    answer(200, view());
    renderWithQueries(<Page />);
    expect(await screen.findByRole("heading", { level: 1, name: "Money talk" })).toBeTruthy();
    expect(screen.getByText("You’re going.")).toBeTruthy();
    expect(screen.getByText("Where to join")).toBeTruthy();
    expect(screen.getByRole("link", { name: /zoom\.us\/j\/5550001111/ }).getAttribute("href")).toBe(ZOOM);
    expect(sent(0)).toEqual({ url: "/api/gatherings/manage", body: { token: "tok-123" } });
  });

  it("offers her calendar while she is coming to an event that is on, and never otherwise", async () => {
    const saves = () => screen.queryAllByRole("button", { name: /calendar/i }).length + screen.queryAllByRole("link", { name: /calendar/i }).length;
    for (const [over, shown] of [
      [{}, true], [{ rsvp: { name: "Vi", email: "vi@x.test", status: "NOT_GOING", plusOnes: 0 }, joinDetails: null }, false],
      [{ event: { ...event, status: "CANCELLED" } }, false],
    ] as [Partial<GuestRsvpView>, boolean][]) {
      answer(200, view(over));
      renderWithQueries(<Page />);
      await screen.findByRole("heading", { level: 1, name: "Money talk" });
      expect(saves() > 0).toBe(shown);
      cleanup();
    }
  });

  it("changes her answer once, and says a new link is in her email", async () => {
    answer(200, view());
    answer(200, { status: "NOT_GOING", emailed: true });
    renderWithQueries(<Page />);
    const change = await screen.findByRole("button", { name: "Change my RSVP" });
    expect((change as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Can’t go" }));
    fireEvent.click(change);
    expect(await screen.findByText("We’ve emailed you a confirmation with a new link; this one is used.")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText("You can’t go."))); // the form and its button are gone
    expect(sent(1)).toEqual({ url: "/api/gatherings/manage", body: { token: "tok-123", status: "NOT_GOING" } });
    expect(screen.queryByText("Where to join")).toBeNull();
  });

  it("her calendar entry has the call after a change too, and no page she can't open for a members-only event", async () => {
    const google = () => decodeURIComponent(screen.getByRole("link", { name: /^Google Calendar/ }).getAttribute("href")!.replaceAll("+", " "));
    answer(200, view({ membersOnly: true, rsvp: { name: "Vi", email: "vi@x.test", status: "NOT_GOING", plusOnes: 0 }, joinDetails: null }));
    answer(200, { status: "GOING", emailed: true, joinDetails: ZOOM });
    renderWithQueries(<Page />);
    fireEvent.click(await screen.findByRole("radio", { name: /^Going/ }));
    fireEvent.click(screen.getByRole("button", { name: "Change my RSVP" }));
    await screen.findByText(/this one is used/);
    expect(google()).toContain(ZOOM);
    expect(google()).not.toContain("/events/money-talk");
  });

  it("shows who she brings, warns before a change drops them, and lets her say how many with a Going", async () => {
    answer(200, view({ rsvp: { name: "Vi", email: "vi@x.test", status: "GOING", plusOnes: 2 } }));
    renderWithQueries(<Page />);
    expect(await screen.findByText("You’re going, with 2 guests.")).toBeTruthy();
    const guests = () => screen.getByLabelText("Guests you’re bringing") as HTMLInputElement;
    const change = () => screen.getByRole("button", { name: "Change my RSVP" }) as HTMLButtonElement;
    expect(guests().value).toBe("2");
    expect(change().disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Maybe" }));
    expect(screen.getByText("The places for your 2 guests go with this change.")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /^Going/ }));
    fireEvent.change(guests(), { target: { value: "40" } });
    fireEvent.click(change());
    expect(await screen.findByText("Bring between 0 and 10 guests.")).toBeTruthy();
    fireEvent.change(guests(), { target: { value: "1" } });
    answer(200, { status: "GOING", plusOnes: 1, emailed: true });
    fireEvent.click(change());
    expect(await screen.findByText("You’re going, with 1 guest.")).toBeTruthy();
    expect(sent(1).body).toEqual({ token: "tok-123", status: "GOING", plusOnes: 1 });
  });

  it("sends her to where the RSVPs moved, with no form that can't work", async () => {
    answer(200, view({ event: { ...event, rsvp: { place: "partiful", url: "https://partiful.com/e/abc", lumaId: null } } }));
    renderWithQueries(<Page />);
    expect(await screen.findByText("RSVPs for this event are on Partiful.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Partiful/ }).getAttribute("href")).toBe("https://partiful.com/e/abc");
    expect(screen.getByText("You’re going.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change my RSVP" })).toBeNull();
  });

  it("stops showing her old answer when the link turns out to be used", async () => {
    answer(200, view());
    answer(404, { error: "This link has been used or has expired.", code: "NOT_FOUND" });
    renderWithQueries(<Page />);
    fireEvent.click(await screen.findByRole("radio", { name: "Can’t go" }));
    fireEvent.click(screen.getByRole("button", { name: "Change my RSVP" }));
    expect(await screen.findByText("This link has been used or has expired.")).toBeTruthy();
    expect(screen.queryByText("You’re going.")).toBeNull();
  });

  it("a change follows on this device's copy of her answer, and only if it is hers", async () => {
    window.localStorage.setItem("twc-rsvp-last:evt1", JSON.stringify({ email: "vi@x.test", name: "Vi", status: "GOING", plusOnes: 2 }));
    answer(200, view());
    answer(200, { status: "MAYBE", emailed: true });
    renderWithQueries(<Page />);
    fireEvent.click(await screen.findByRole("radio", { name: "Maybe" }));
    fireEvent.click(screen.getByRole("button", { name: "Change my RSVP" }));
    await screen.findByText(/this one is used/);
    expect(JSON.parse(window.localStorage.getItem("twc-rsvp-last:evt1")!)).toEqual({ email: "vi@x.test", name: "Vi", status: "MAYBE", plusOnes: 0 });
    cleanup();
    // Another guest's answer kept on this device stays as it was.
    const theirs = { email: "rosa@x.test", name: "Rosa", status: "GOING", plusOnes: 1 };
    window.localStorage.setItem("twc-rsvp-last:evt1", JSON.stringify(theirs));
    answer(200, view());
    answer(200, { status: "NOT_GOING", emailed: true });
    renderWithQueries(<Page />);
    fireEvent.click(await screen.findByRole("radio", { name: "Can’t go" }));
    fireEvent.click(screen.getByRole("button", { name: "Change my RSVP" }));
    await screen.findByText(/this one is used/);
    expect(JSON.parse(window.localStorage.getItem("twc-rsvp-last:evt1")!)).toEqual(theirs);
  });

  it("stops saying she waits once she can't go, on the device she joined the waitlist from only", async () => {
    window.localStorage.setItem("twc-waitlist:evt1", "vi@x.test");
    answer(200, view());
    answer(200, { status: "NOT_GOING", emailed: true });
    renderWithQueries(<Page />);
    fireEvent.click(await screen.findByRole("radio", { name: "Can’t go" }));
    fireEvent.click(screen.getByRole("button", { name: "Change my RSVP" }));
    await screen.findByText(/this one is used/);
    expect(window.localStorage.getItem("twc-waitlist:evt1")).toBeNull();
  });

  it("stops saying she waits as soon as her link shows the seat the host gave her", async () => {
    window.localStorage.setItem("twc-waitlist:evt1", "vi@x.test");
    answer(200, view());
    renderWithQueries(<Page />);
    await screen.findByText("You’re going.");
    await waitFor(() => expect(window.localStorage.getItem("twc-waitlist:evt1")).toBeNull());
  });

  it("doesn't link a members-only event's page, which a guest can't open", async () => {
    answer(200, view({ membersOnly: true }));
    renderWithQueries(<Page />);
    await screen.findByText("You’re going.");
    expect(screen.queryByRole("link", { name: "See the event" })).toBeNull();
  });

  it("links the event on the calendar she answered on", async () => {
    answer(200, view({ business: "acme" }));
    renderWithQueries(<Page />);
    expect((await screen.findByRole("link", { name: "See the event" })).getAttribute("href")).toBe("/events/money-talk?business=acme");
  });

  it("another emailed link opened in this tab shows that one, never the one before", async () => {
    let first!: (r: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise((r) => { first = r; }));
    answer(200, view({ event: { ...event, title: "Second" } }));
    renderWithQueries(<Page />);
    window.history.replaceState(null, "", "/rsvp#token=tok-456");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(await screen.findByRole("heading", { level: 1, name: "Second" })).toBeTruthy();
    first(new Response(JSON.stringify(view()), { status: 200 }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Second");
    expect(sent(1).body).toEqual({ token: "tok-456" });
  });

  it("shows a refused change beside the form, and keeps it", async () => {
    answer(200, view({ rsvp: { name: "Vi", email: "vi@x.test", status: "MAYBE", plusOnes: 0 } }));
    answer(409, { error: "This event is full.", code: "EVENT_FULL" });
    renderWithQueries(<Page />);
    fireEvent.click(await screen.findByRole("radio", { name: "Going" }));
    fireEvent.click(screen.getByRole("button", { name: "Change my RSVP" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This event is full.");
    expect(screen.getByRole("button", { name: "Change my RSVP" })).toBeTruthy();
  });

  it("says so for a used or expired link, and for one with no token, without asking", async () => {
    answer(404, { error: "This link has been used or has expired.", code: "NOT_FOUND" });
    renderWithQueries(<Page />);
    expect((await screen.findByRole("alert")).textContent).toBe("This link has been used or has expired.");
    cleanup();
    window.history.replaceState(null, "", "/rsvp");
    renderWithQueries(<Page />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/isn’t complete/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
