// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";
import { EventList } from "./events-ui";
import { forgetEndedRsvps } from "./queries";
import { RsvpForm, RsvpPanel } from "./rsvp";
import { GetTickets, TicketReturn } from "@/features/tickets/GetTickets";
import { TICKET_POLL_MS } from "@/features/tickets/client";
import type { CalEvent } from "./types";

vi.mock("./fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/events/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const event: CalEvent = {
  uid: "evt1", slug: "supper", title: "Supper club", description: null, category: null, coverImageUrl: null, startTime: future(2), endTime: future(3),
  timeZone: "America/New_York", location: null, capacity: 10, status: "SCHEDULED", host: { name: "Host", username: "twc" },
  goingCount: 1, maybeCount: 0, spotsLeft: 9, attendees: [],
};
const posts: { url: string; body: Record<string, unknown> }[] = [];
let replies: (Response | Error)[] = [];
beforeEach(() => {
  posts.length = 0;
  replies = [];
  fake.reset();
  window.localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    posts.push({ url, body: JSON.parse(String(init.body)) });
    const next = replies.shift()!;
    if (next instanceof Error) throw next;
    return next;
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const saved = (status = "GOING", uid = "r1") => Response.json({ uid, status, plusOnes: 0 });
const refused = (status: number, code: string, error = "Refused") => Response.json({ error, code }, { status });
const fill = () => {
  fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: "Rosa" } });
  fireEvent.change(screen.getByLabelText(/Email/), { target: { value: "rosa@x.test" } });
};
const send = () => fireEvent.click(screen.getByRole("button", { name: /Send my RSVP|Update my RSVP/ }));
const statusText = () => screen.getAllByRole("status").map((n) => n.textContent).join(" ");

describe("RsvpPanel", () => {
  it("shows field errors tied to their inputs, and sends nothing", async () => {
    renderWithQueries(<RsvpPanel event={event} />);
    send();
    const name = await screen.findByLabelText(/Your name/);
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(name.getAttribute("aria-describedby")!)?.textContent).toMatch(/add your name/);
    expect(screen.getByLabelText(/Email/).getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toMatch(/fix the highlighted/);
    expect(posts).toEqual([]);
  });

  it("confirms, announces it, and changes the RSVP with the stored uid", async () => {
    replies = [saved("GOING", "r1"), saved("MAYBE", "r1")];
    renderWithQueries(<RsvpPanel event={event} />);
    fill();
    send();
    expect(await screen.findByText("You’re going. See you there!", { selector: "p.font-display" })).toBeTruthy();
    expect(statusText()).toMatch(/You’re going/);
    expect(posts[0].url).toBe("/api/gatherings/evt1/rsvp");
    expect(posts[0].body.rsvpUid).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "Change my RSVP" }));
    fireEvent.click(screen.getByRole("radio", { name: "Maybe" }));
    send();
    expect(await screen.findByText("You’re down as a maybe.", { selector: "p.font-display" })).toBeTruthy();
    expect(posts[1].body).toMatchObject({ rsvpUid: "r1", status: "MAYBE", email: "rosa@x.test" });
  });

  it("keeps what she typed and chose before the page's script arrived", async () => {
    const client = new QueryClient();
    const page = <QueryClientProvider client={client}><RsvpForm event={event} onSaved={() => undefined} /></QueryClientProvider>;
    const box = document.body.appendChild(document.createElement("div"));
    box.innerHTML = renderToString(page);
    const at = <T extends Element>(selector: string) => box.querySelector<T>(selector)!;
    at<HTMLInputElement>("input[value=NOT_GOING]").checked = true;
    at<HTMLInputElement>("[autocomplete=name]").value = "Early Typist";
    at<HTMLInputElement>("[type=email]").value = "early@x.test";
    const root = await act(async () => hydrateRoot(box, page));
    expect([at<HTMLInputElement>("input:checked").value, at<HTMLInputElement>("[autocomplete=name]").value, at<HTMLInputElement>("[type=email]").value])
      .toEqual(["NOT_GOING", "Early Typist", "early@x.test"]);
    expect(at("[type=number]")).toBeNull();
    act(() => root.unmount());
    box.remove();
  });

  it("shows this device's RSVP again on return", async () => {
    window.localStorage.setItem("twc-rsvp-last:evt1", JSON.stringify({ email: "rosa@x.test", name: "Rosa", status: "MAYBE", plusOnes: 0 }));
    renderWithQueries(<RsvpPanel event={event} />);
    expect(await screen.findByText("You’re down as a maybe.", { selector: "p.font-display" })).toBeTruthy();
  });

  it("full for her and her guests isn't full for her: Going stays, the guests field says what to do, no waitlist", async () => {
    replies = [refused(409, "EVENT_FULL", "This event is full."), saved("GOING")];
    renderWithQueries(<RsvpPanel event={event} />);
    fill();
    fireEvent.change(screen.getByLabelText(/guests/i), { target: { value: "2" } });
    send();
    expect(await screen.findByText("There isn’t room left for you and 2 guests.")).toBeTruthy();
    expect(screen.getByLabelText(/guests/i).getAttribute("aria-invalid")).toBe("true");
    expect(screen.queryByRole("button", { name: /waitlist/i })).toBeNull();
    fireEvent.change(screen.getByLabelText(/guests/i), { target: { value: "0" } });
    send();
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1]!.body).toMatchObject({ status: "GOING" });
  });

  it("EVENT_FULL offers Maybe, which sends", async () => {
    replies = [refused(409, "EVENT_FULL", "This event is full."), saved("MAYBE")];
    renderWithQueries(<RsvpPanel event={event} />);
    fill();
    send();
    fireEvent.click(await screen.findByRole("button", { name: "Put me down as a maybe" }));
    expect(await screen.findByText("You’re down as a maybe.", { selector: "p.font-display" })).toBeTruthy();
    expect(posts[1].body).toMatchObject({ status: "MAYBE", plusOnes: 0 });
  });

  it("RSVP_EXISTS explains what to do, and emails her link to the address she typed (task E-15b)", async () => {
    replies = [refused(409, "RSVP_EXISTS"), Response.json({ sent: true })];
    renderWithQueries(<RsvpPanel event={event} business="acme" />);
    fill();
    send();
    expect(await screen.findByText(/already RSVP’d\. Use the link in the email we sent you/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Email me my link" }));
    expect(await screen.findByText(/we’ve sent it a link to change the answer/, { selector: ".twc-notice p" })).toBeTruthy();
    expect(posts[1]).toEqual({ url: "/api/gatherings/evt1/rsvp-link", body: { email: "rosa@x.test", business: "acme" } });
    expect(screen.queryByRole("button", { name: "Email me my link" })).toBeNull();
  });

  it("a refused link request says why and keeps its button; a new address clears what was said for the old one", async () => {
    replies = [refused(409, "RSVP_EXISTS"), refused(429, "RATE_LIMITED", "Too many tries. Please wait a moment and try again."), Response.json({ sent: true })];
    renderWithQueries(<RsvpPanel event={event} />);
    fill();
    send();
    fireEvent.click(await screen.findByRole("button", { name: "Email me my link" }));
    expect(await screen.findByText("Too many tries. Please wait a moment and try again.", { selector: ".twc-notice p" })).toBeTruthy();
    expect(screen.queryByText(/already RSVP’d/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Email me my link" }));
    await screen.findByText(/we’ve sent it a link/, { selector: ".twc-notice p" });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: "other@x.test" } });
    expect(screen.queryByText(/we’ve sent it a link/, { selector: ".twc-notice p" })).toBeNull();
  });

  it("RATE_LIMITED says so, with no retry button to hammer", async () => {
    replies = [refused(429, "RATE_LIMITED", "Too many tries. Please wait a moment and try again.")];
    renderWithQueries(<RsvpPanel event={event} />);
    fill();
    send();
    expect((await screen.findAllByText(/Too many tries/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("a network error keeps the form and retries", async () => {
    replies = [new TypeError("offline"), saved()];
    renderWithQueries(<RsvpPanel event={event} />);
    fill();
    send();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("You’re going. See you there!", { selector: "p.font-display" })).toBeTruthy();
    await waitFor(() => expect(posts).toHaveLength(2));
  });

  it("moves focus to the first field it marked, not the button", async () => {
    renderWithQueries(<RsvpPanel event={event} />);
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: "Rosa" } });
    send();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/Email/)));
  });

  it("after sending, focus follows the confirmation that replaced the form", async () => {
    replies = [saved("GOING")];
    renderWithQueries(<RsvpPanel event={event} />);
    fill();
    send();
    await screen.findByText("You’re going. See you there!", { selector: "p.font-display" });
    await waitFor(() => expect(document.activeElement?.textContent).toContain("You’re going. See you there!"));
  });

  it("tells a signed-out visitor that members answer in one tap, after logging in", () => {
    const { unmount } = renderWithQueries(<RsvpPanel event={event} signedIn={false} />);
    expect(screen.getByRole("link", { name: "Log in" }).getAttribute("href")).toBe("/auth?next=%2Fevents%2Fsupper"); // back to the event after (A-51)
    // A link inside a sentence is underlined, not told apart by colour alone (WCAG 1.4.1): TextLink's inline look.
    expect(screen.getByRole("link", { name: "Log in" }).className.split(" ")).toContain("twc-inlink");
    expect(screen.getByText(/to answer in one tap/)).toBeTruthy();
    unmount();
    // Signed in but not (yet) a member, or another business's event: no such promise.
    const again = renderWithQueries(<RsvpPanel event={event} signedIn />);
    expect(screen.queryByRole("link", { name: "Log in" })).toBeNull();
    again.unmount();
    renderWithQueries(<RsvpPanel event={event} signedIn={false} business="other" />);
    expect(screen.queryByRole("link", { name: "Log in" })).toBeNull();
  });

  it("a cancelled or ended event's panel is headed by what happened, not by the question", () => {
    const { unmount } = renderWithQueries(<RsvpPanel event={{ ...event, status: "CANCELLED" }} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Cancelled");
    expect(screen.queryByText("Are you coming?")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
    unmount();
    const ended = renderWithQueries(<RsvpPanel event={{ ...event, startTime: future(-3), endTime: future(-2) }} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Ended");
    expect(screen.queryByRole("progressbar")).toBeNull(); // no "9 of 10 spots left" on an event that is over
    ended.unmount();
    renderWithQueries(<RsvpPanel event={event} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Are you coming?");
  });

  it("offers no form on a cancelled or ended event", () => {
    const { unmount } = renderWithQueries(<RsvpPanel event={{ ...event, status: "CANCELLED" }} />);
    expect(screen.getByText("This event has been cancelled.")).toBeTruthy();
    expect(screen.queryByRole("form")).toBeNull();
    unmount();
    renderWithQueries(<RsvpPanel event={{ ...event, startTime: future(-3), endTime: future(-2) }} />);
    expect(screen.getByText("This event has ended.")).toBeTruthy();
  });
});

describe("an online event's call link, for a guest: only by email (owner's answer to question 10, task E-15b)", () => {
  const ZOOM = "https://zoom.us/j/5550001111";
  const online: CalEvent = { ...event, location: "Online", mode: "online" };
  const emailed = (status: string, joining = status !== "NOT_GOING") => Response.json({ uid: "r1", status, plusOnes: 0, emailed: true, ...(joining ? { joining } : {}) });

  it("is never on the panel, before or after Going: she is told it is in her email", async () => {
    replies = [emailed("GOING")];
    const view = renderWithQueries(<RsvpPanel event={online} />);
    expect(view.container.innerHTML).not.toContain("zoom.us");
    expect(screen.queryByText("Where to join")).toBeNull();
    fill();
    send();
    await screen.findByText("You’re going. See you there!", { selector: "p.font-display" });
    expect(screen.getByText("We’ve emailed you a confirmation with how to join and a link to change your answer.")).toBeTruthy();
    expect(screen.queryByText("Where to join")).toBeNull();
    expect(view.container.innerHTML).not.toContain("zoom.us");
  });

  it("a Can't go is told of the email and its link, without the joining", async () => {
    replies = [emailed("NOT_GOING")];
    renderWithQueries(<RsvpPanel event={online} />);
    fill();
    fireEvent.click(screen.getByRole("radio", { name: "Can’t go" }));
    send();
    await screen.findByText("Thanks for letting us know.", { selector: "p.font-display" });
    expect(screen.getByText("We’ve emailed you a confirmation and a link to change your answer.")).toBeTruthy();
  });

  it("an in-person event's confirmation names no joining, and an answer whose mail wasn't sent claims none", async () => {
    replies = [emailed("GOING", false), saved("MAYBE")];
    renderWithQueries(<RsvpPanel event={{ ...event, location: "Astoria Park, Queens", mode: "in_person" }} />);
    fill();
    send();
    expect(await screen.findByText("We’ve emailed you a confirmation and a link to change your answer.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change my RSVP" }));
    fireEvent.click(screen.getByRole("radio", { name: "Maybe" }));
    send();
    await screen.findByText("You’re down as a maybe.", { selector: "p.font-display" });
    expect(screen.queryByText(/We’ve emailed you/)).toBeNull();
  });

  it("a call's link an older page kept on this device is dropped, never shown", async () => {
    window.localStorage.setItem("twc-rsvp-last:evt1", JSON.stringify({ email: "rosa@x.test", name: "Rosa", status: "GOING", plusOnes: 0 }));
    window.localStorage.setItem("twc-rsvp-link:evt1", JSON.stringify({ link: ZOOM, key: "k1" }));
    const view = renderWithQueries(<RsvpPanel event={online} />);
    await screen.findByText("You’re going. See you there!", { selector: "p.font-display" });
    await waitFor(() => expect(window.localStorage.getItem("twc-rsvp-link:evt1")).toBeNull());
    expect(view.container.innerHTML).not.toContain("zoom.us");
  });
});

describe("a guest's answer on a shared device (audit A-34)", () => {
  const keep = (uid = "evt1") => {
    window.localStorage.setItem(`twc-rsvp-last:${uid}`, JSON.stringify({ email: "rosa@x.test", name: "Rosa", status: "GOING", plusOnes: 0 }));
    window.localStorage.setItem(`twc-rsvp:${uid}:rosa@x.test`, "r1");
    window.localStorage.setItem(`twc-rsvp-link:${uid}`, JSON.stringify({ link: "https://zoom.us/j/1", key: "k1" }));
    window.localStorage.setItem(`twc-waitlist:${uid}`, "rosa@x.test");
  };
  const kept = (uid = "evt1") => Object.keys(window.localStorage).filter((k) => k.includes(`:${uid}`)).sort();

  it("\"Not you? Forget this device\" drops everything kept for the event and leaves an empty form, focused", async () => {
    keep();
    keep("other");
    renderWithQueries(<RsvpPanel event={event} />);
    await screen.findByText("You’re going. See you there!", { selector: "p.font-display" });
    fireEvent.click(screen.getByRole("button", { name: "Not you? Forget this device" }));
    expect(kept()).toEqual([]);
    expect(kept("other")).toHaveLength(5); // its four, and the end the sweep gave them
    const name = screen.getByLabelText(/Your name/) as HTMLInputElement;
    expect(name.value).toBe("");
    expect((screen.getByLabelText(/Email/) as HTMLInputElement).value).toBe("");
    expect(document.activeElement).toBe(name);
    expect(screen.queryByText("Rosa · rosa@x.test")).toBeNull();
    expect(screen.queryByRole("button", { name: "Not you? Forget this device" })).toBeNull();
    expect(statusText()).toMatch(/no longer keeps your RSVP/);
  });

  it("keeps her address while she changes her answer, so a change is never a second seat", async () => {
    keep();
    window.localStorage.removeItem("twc-waitlist:evt1");
    replies = [saved("MAYBE", "r1")];
    renderWithQueries(<RsvpPanel event={event} />);
    fireEvent.click(await screen.findByRole("button", { name: "Change my RSVP" }));
    const email = screen.getByLabelText(/Email/) as HTMLInputElement;
    expect(email.readOnly).toBe(true);
    fireEvent.change(email, { target: { value: "someone@else.test" } });
    expect(email.value).toBe("rosa@x.test");
    expect(screen.getByText(/Not you\? Forget this device below/)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Maybe" }));
    send();
    await screen.findByText("You’re down as a maybe.", { selector: "p.font-display" });
    expect(posts[0].body).toMatchObject({ email: "rosa@x.test", rsvpUid: "r1" });
  });

  it("a first answer's address is typed freely", () => {
    renderWithQueries(<RsvpPanel event={event} />);
    expect((screen.getByLabelText(/Email/) as HTMLInputElement).readOnly).toBe(false);
  });

  it("is kept until the event ends, then dropped: this event's on its ended page, any other's on the next event page", async () => {
    replies = [saved("GOING", "r1")];
    const first = renderWithQueries(<RsvpPanel event={event} />);
    fill();
    send();
    await screen.findByText("You’re going. See you there!", { selector: "p.font-display" });
    expect(window.localStorage.getItem("twc-rsvp-ends:evt1")).toBe(event.endTime);
    first.unmount();
    // An event that ended since, kept before this change (no end recorded): its own page drops it.
    keep("past");
    renderWithQueries(<RsvpPanel event={{ ...event, uid: "past", startTime: future(-3), endTime: future(-2) }} />);
    expect(kept("past")).toEqual([]);
    cleanup();
    // One that ended over a week ago, with its end recorded, goes when any event page opens; one still to come stays,
    // and so does one that ended a day ago, which may have moved later (only its own page knows).
    keep("gone");
    window.localStorage.setItem("twc-rsvp-ends:gone", future(-8));
    keep("lately");
    window.localStorage.setItem("twc-rsvp-ends:lately", future(-1));
    renderWithQueries(<RsvpPanel event={{ ...event, uid: "another" }} />);
    expect(kept("gone")).toEqual([]);
    expect(kept("lately")).toHaveLength(5);
    expect(window.localStorage.getItem("twc-rsvp-last:evt1")).not.toBeNull();
  });

  it("keeps the answer for an event that moved later, when its page opens after the old end", () => {
    keep("moved");
    window.localStorage.setItem("twc-rsvp-ends:moved", future(-1));
    const ends = future(5);
    renderWithQueries(<RsvpPanel event={{ ...event, uid: "moved", endTime: ends }} />);
    expect(window.localStorage.getItem("twc-rsvp-last:moved")).not.toBeNull();
    expect(window.localStorage.getItem("twc-rsvp:moved:rosa@x.test")).toBe("r1");
    expect(window.localStorage.getItem("twc-rsvp-ends:moved")).toBe(ends);
  });

  it("keeps nothing on a device that can't also keep when to forget it", async () => {
    const setItem = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (key.startsWith("twc-rsvp-ends:")) throw new DOMException("full", "QuotaExceededError");
      setItem.call(this, key, value);
    });
    replies = [saved("GOING", "r1")];
    renderWithQueries(<RsvpPanel event={event} />);
    fill();
    send();
    await screen.findByText("You’re going. See you there!", { selector: "p.font-display" });
    spy.mockRestore();
    expect(kept()).toEqual([]);
  });

  it("an answer still on its way when she forgets the device stores and shows nothing", async () => {
    keep();
    window.localStorage.removeItem("twc-waitlist:evt1");
    let answer!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => { answer = r; })));
    renderWithQueries(<RsvpPanel event={event} />);
    fireEvent.click(await screen.findByRole("button", { name: "Change my RSVP" }));
    send();
    fireEvent.click(screen.getByRole("button", { name: "Not you? Forget this device" }));
    answer(saved("MAYBE", "r1") as Response);
    await new Promise((r) => setTimeout(r, 20));
    expect(kept()).toEqual([]);
    expect(screen.queryByText("You’re down as a maybe.", { selector: "p.font-display" })).toBeNull();
    expect((screen.getByLabelText(/Your name/) as HTMLInputElement).value).toBe("");
  });

  it("an answer still on its way when she leaves the page is kept, so she can still change it", async () => {
    let answer!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => { answer = r; })));
    const { unmount } = renderWithQueries(<RsvpPanel event={event} />);
    fill();
    send();
    unmount();
    answer(saved("GOING", "r1") as Response);
    await vi.waitFor(() => expect(window.localStorage.getItem("twc-rsvp:evt1:rosa@x.test")).toBe("r1"));
    expect(window.localStorage.getItem("twc-rsvp-ends:evt1")).toBe(event.endTime);
  });

  it("forgotten in another tab, this tab shows it no more", async () => {
    keep();
    renderWithQueries(<RsvpPanel event={event} />);
    await screen.findByText("You’re going. See you there!", { selector: "p.font-display" });
    for (const key of kept()) window.localStorage.removeItem(key);
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: "twc-rsvp-last:evt1", oldValue: "{}", newValue: null })); });
    expect(screen.queryByText("You’re going. See you there!", { selector: "p.font-display" })).toBeNull();
    expect(screen.queryByText(/zoom\.us/)).toBeNull();
    expect((screen.getByLabelText(/Your name/) as HTMLInputElement).value).toBe("");
    expect(screen.queryByRole("button", { name: "Not you? Forget this device" })).toBeNull();
  });

  it("forgotten in another tab, a waitlist editor left open there starts empty", async () => {
    window.localStorage.setItem("twc-waitlist:evt1", "rosa@x.test");
    renderWithQueries(<RsvpPanel event={{ ...event, goingCount: 10, spotsLeft: 0 }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Change my RSVP" }));
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: "Rosa" } });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: "rosa@x.test" } });
    window.localStorage.removeItem("twc-waitlist:evt1");
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: "twc-waitlist:evt1", oldValue: "rosa@x.test", newValue: null })); });
    expect((screen.getByLabelText(/Your name/) as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText(/Email/) as HTMLInputElement).value).toBe("");
  });

  it("forgets an answer kept under an address with a colon in it", async () => {
    keep();
    window.localStorage.setItem("twc-rsvp:evt1:\"a:b\"@x.test", "r2");
    renderWithQueries(<RsvpPanel event={event} />);
    fireEvent.click(await screen.findByRole("button", { name: "Not you? Forget this device" }));
    expect(kept()).toEqual([]);
  });

  it("gives what was kept before an end was recorded 30 days from the first sweep, then drops it", () => {
    keep("legacy");
    const first = Date.now();
    renderWithQueries(<RsvpPanel event={{ ...event, uid: "another" }} />);
    expect(kept("legacy")).toHaveLength(5);
    forgetEndedRsvps(first + 29 * 86_400_000);
    expect(kept("legacy")).toHaveLength(5);
    forgetEndedRsvps(first + 30 * 86_400_000 + 1000);
    expect(kept("legacy")).toEqual([]);
  });
});

describe("a full event's waitlist (guests)", () => {
  const full: CalEvent = { ...event, goingCount: 10, spotsLeft: 0 };
  const joined = () => Response.json({ waitlisted: true });

  it.each([
    ["no answer", () => new TypeError("Failed to fetch")],
    ["a bare 500", () => new Response("<html>", { status: 500 })],
  ])("after %s, Try again joins the waitlist again, never sends an RSVP", async (_label, failure) => {
    replies = [failure(), joined()];
    renderWithQueries(<RsvpPanel event={full} />);
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Join the waitlist" }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("You’re on the waitlist.", { selector: "p.font-display" })).toBeTruthy();
    expect(posts.map((p) => p.url)).toEqual(["/api/gatherings/evt1/waitlist", "/api/gatherings/evt1/waitlist"]);
  });

  it("a full event paid at the door (SYE-69) offers a guest the waitlist too", async () => {
    replies = [joined()];
    renderWithQueries(<RsvpPanel event={{ ...full, access: { kind: "ticketed", memberPrice: "$15", guestPrice: "$30", atDoor: true } }} />);
    expect(screen.getByText("Pay at the door.")).toBeTruthy();
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Join the waitlist" }));
    expect(await screen.findByText("You’re on the waitlist.", { selector: "p.font-display" })).toBeTruthy();
    expect(posts[0]).toEqual({ url: "/api/gatherings/evt1/waitlist", body: { name: "Rosa", email: "rosa@x.test" } });
  });

  it("Can't go takes her off the waitlist on this device too, but never someone else's place kept here", async () => {
    window.localStorage.setItem("twc-waitlist:evt1", "rosa@x.test");
    replies = [saved("NOT_GOING")];
    renderWithQueries(<RsvpPanel event={full} />);
    fireEvent.click(screen.getByRole("button", { name: "Change my RSVP" }));
    fireEvent.click(screen.getByRole("radio", { name: "Can’t go" }));
    fill();
    send();
    await waitFor(() => expect(window.localStorage.getItem("twc-waitlist:evt1")).toBeNull());
    cleanup();
    window.localStorage.clear();
    window.localStorage.setItem("twc-waitlist:evt1", "ana@x.test");
    replies = [saved("NOT_GOING")];
    renderWithQueries(<RsvpPanel event={full} />);
    fireEvent.click(screen.getByRole("button", { name: "Change my RSVP" }));
    fireEvent.click(screen.getByRole("radio", { name: "Can’t go" }));
    fill();
    send();
    await waitFor(() => expect(posts).toHaveLength(2));
    await waitFor(() => expect(window.localStorage.getItem("twc-rsvp-last:evt1")).not.toBeNull());
    expect(window.localStorage.getItem("twc-waitlist:evt1")).toBe("ana@x.test");
    window.localStorage.removeItem("twc-waitlist:evt1");
  });

  it("offers the waitlist next to Send, posts only name and email, and says so on return", async () => {
    replies = [joined()];
    const { unmount } = renderWithQueries(<RsvpPanel event={full} />);
    expect(screen.getByText(/This event is full\. Join the waitlist, or say maybe\./)).toBeTruthy();
    // Going can't be taken on a full event, so a new answer starts on Maybe.
    expect((screen.getByRole("radio", { name: "Maybe" }) as HTMLInputElement).checked).toBe(true);
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Join the waitlist" }));
    expect(await screen.findByText("You’re on the waitlist.", { selector: "p.font-display" })).toBeTruthy();
    expect(posts[0]).toEqual({ url: "/api/gatherings/evt1/waitlist", body: { name: "Rosa", email: "rosa@x.test" } });
    // What happens next, as it does: a freed spot alerts the admins (alertOpenSpot), who add people first come first.
    expect(screen.getByText(/If a spot opens, the host hears right away/)).toBeTruthy();
    unmount();
    renderWithQueries(<RsvpPanel event={full} />);
    expect(await screen.findByText("You’re on the waitlist.", { selector: "p.font-display" })).toBeTruthy();
  });

  it("closes Going and makes the waitlist the main action, the RSVP the second, as on the member's panel", () => {
    renderWithQueries(<RsvpPanel event={full} />);
    expect((screen.getByRole("radio", { name: "Going" }) as HTMLInputElement).disabled).toBe(true);
    const waitlist = screen.getByRole("button", { name: "Join the waitlist" });
    const rsvp = screen.getByRole("button", { name: "Send my RSVP" });
    expect(waitlist.className).not.toContain("twc-btn--outline");
    expect(rsvp.className).toContain("twc-btn--outline");
    expect(waitlist.compareDocumentPosition(rsvp) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("someone already going can still keep Going on an event she filled", () => {
    window.localStorage.setItem("twc-rsvp-last:evt1", JSON.stringify({ email: "rosa@x.test", name: "Rosa", status: "GOING", plusOnes: 0 }));
    renderWithQueries(<RsvpPanel event={full} />);
    fireEvent.click(screen.getByRole("button", { name: "Change my RSVP" }));
    expect((screen.getByRole("radio", { name: "Going" }) as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByRole("button", { name: "Update my RSVP" }).className).not.toContain("twc-btn--outline");
  });

  it("asks for name and email before joining, and sends nothing", async () => {
    renderWithQueries(<RsvpPanel event={full} />);
    fireEvent.click(screen.getByRole("button", { name: "Join the waitlist" }));
    expect((await screen.findAllByText(/Add your name and email to join the waitlist/)).length).toBeGreaterThan(0);
    expect(posts).toEqual([]);
  });

  it("EVENT_FULL from Cal on an event that looked open offers the waitlist too", async () => {
    replies = [refused(409, "EVENT_FULL", "This event is full."), joined()];
    renderWithQueries(<RsvpPanel event={event} />);
    expect(screen.queryByRole("button", { name: "Join the waitlist" })).toBeNull();
    fill();
    send();
    const join = await screen.findByRole("button", { name: "Join the waitlist" });
    // The refusal offers the waitlist and a maybe, and Going closes, since the seat is gone.
    expect(screen.getByRole("button", { name: "Put me down as a maybe" })).toBeTruthy();
    expect((screen.getByRole("radio", { name: "Going" }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("radio", { name: "Maybe" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(join);
    expect(await screen.findByText("You’re on the waitlist.", { selector: "p.font-display" })).toBeTruthy();
  });
});

describe("a signed-in member", () => {
  // The seeded answer, and the same answer for every later read (her refetch after a tap); a write's result is unused.
  const mine = (status: string | null, waitlisted = false, plusOnes = 0) => {
    const data = { status, plusOnes, waitlisted };
    fake.results = Array.from({ length: 6 }, () => data);
    return [["rsvps", "event", "evt1"], data] as [unknown[], unknown];
  };

  it("sees her answer from the server, not a form, and changes it in one tap as herself", async () => {
    renderWithQueries(<RsvpPanel event={event} member />, [mine("GOING", false, 2)]);
    expect(screen.getByText("You’re going. See you there!", { selector: "p.font-display" })).toBeTruthy();
    expect(screen.getByText("Bringing 2. If you change your answer, the places for your 2 guests go with it.")).toBeTruthy();
    expect(screen.queryByLabelText(/Email/)).toBeNull();
    expect(screen.getByRole("button", { name: "Going" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Maybe" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["setRsvpFn", { eventId: "evt1", status: "MAYBE" }]));
    expect(posts).toEqual([]);
    await waitFor(() => expect(statusText()).toMatch(/down as a maybe/));
  });

  it("can't tap Going on a full event; joins and leaves the waitlist instead", async () => {
    const full: CalEvent = { ...event, spotsLeft: 0 };
    const { unmount } = renderWithQueries(<RsvpPanel event={full} member />, [mine(null)]);
    expect((screen.getByRole("button", { name: "Going" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Join the waitlist" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["setMemberWaitlistFn", { eventId: "evt1", on: true }]));
    unmount();
    renderWithQueries(<RsvpPanel event={full} member />, [mine(null, true)]);
    expect(screen.getByText("You’re on the waitlist.", { selector: "p.font-display" })).toBeTruthy();
    expect(screen.getByText(/If a spot opens, the host hears right away/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Leave the waitlist" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["setMemberWaitlistFn", { eventId: "evt1", on: false }]));
  });

  it("shows a refusal, such as a seat taken in the meantime", async () => {
    const seeded = mine(null);
    fake.results = [new Error("This event is full."), ...fake.results];
    renderWithQueries(<RsvpPanel event={event} member />, [seeded]);
    fireEvent.click(screen.getByRole("button", { name: "Going" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This event is full.");
  });

  it("another business's event, or the check still running, never shows her the member path", () => {
    const { unmount } = renderWithQueries(<RsvpPanel event={event} member business="other" />, [mine("GOING")]);
    expect(screen.getByLabelText(/Email/)).toBeTruthy();
    unmount();
    renderWithQueries(<RsvpPanel event={event} member checking />, [mine("GOING")]);
    expect(screen.queryByLabelText(/Email/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Going" })).toBeNull();
  });
});

describe("an event whose RSVPs are elsewhere", () => {
  const partiful: CalEvent = { ...event, capacity: null, spotsLeft: null, goingCount: 0, rsvp: { place: "partiful", url: "https://partiful.com/e/abc", lumaId: null } };
  const luma: CalEvent = { ...partiful, rsvp: { place: "luma", url: "https://luma.com/abc", lumaId: "evt-Ab12" } };

  it.each([["a visitor", {}], ["a signed-out visitor", { signedIn: false }], ["a member", { member: true, signedIn: true }], ["someone still being checked", { checking: true }]])(
    "%s gets one button, in a new tab, and no form", (_who, props) => {
      const { container } = renderWithQueries(<RsvpPanel event={partiful} {...props} />);
      const link = screen.getByRole("link", { name: /^RSVP on Partiful/ });
      expect(link.getAttribute("href")).toBe("https://partiful.com/e/abc");
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
      expect(link.textContent).toMatch(/opens in a new tab/);
      expect(screen.getAllByRole("link")).toHaveLength(1);
      expect(screen.queryAllByRole("button")).toEqual([]);
      expect(container.querySelector("form, input, iframe, progress")).toBeNull();
      expect(fake.calls).toEqual([]);
    });

  it("loads Luma's form only when asked, named for the event, with Luma itself still a tap away", () => {
    const { container } = renderWithQueries(<RsvpPanel event={luma} member />);
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.innerHTML).not.toContain("luma.com/embed");
    fireEvent.click(screen.getByRole("button", { name: "RSVP here" }));
    const frame = screen.getByTitle("RSVP to Supper club on Luma");
    expect(frame.getAttribute("src")).toBe("https://luma.com/embed/event/evt-Ab12/simple");
    expect(document.activeElement).toBe(frame);
    expect(screen.queryByRole("button", { name: "RSVP here" })).toBeNull();
    expect(screen.getByRole("link", { name: /^Open in Luma/ }).getAttribute("href")).toBe("https://luma.com/abc");
  });

  it("without Luma's id there is only the button", () => {
    renderWithQueries(<RsvpPanel event={{ ...luma, rsvp: { ...luma.rsvp!, lumaId: null } }} />);
    expect(screen.getByRole("link", { name: /^RSVP on Luma/ })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a cancelled or ended one offers no way in", () => {
    for (const over of [{ status: "CANCELLED" as const }, { endTime: future(-1) }]) {
      const { unmount } = renderWithQueries(<RsvpPanel event={{ ...luma, ...over }} />);
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
      unmount();
    }
  });

  it("the programme strip names the place, and still opens the event's own page", () => {
    renderWithQueries(<EventList events={[partiful, { ...partiful, uid: "gone", title: "Gone", status: "CANCELLED" }]} />);
    expect(screen.getAllByText("RSVP on Partiful")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Supper club" }).getAttribute("href")).toBe("/events/supper");
  });

  it("a form left open when it moved says where to go and asks for the event again", async () => {
    replies = [refused(409, "RSVP_ELSEWHERE", "RSVPs for this event are on Partiful.")];
    const { queryClient } = renderWithQueries(<RsvpPanel event={event} />);
    const again = vi.spyOn(queryClient, "invalidateQueries");
    fill();
    send();
    expect(await screen.findByText("RSVPs for this event are on Partiful.", { selector: ".twc-notice p" })).toBeTruthy();
    expect(again).toHaveBeenCalledWith({ queryKey: ["cal"] });
  });

  it("keeps the reader in the panel when the form under her turns into the button, and takes focus from nobody else", () => {
    const { rerender, queryClient } = renderWithQueries(<RsvpPanel event={event} />);
    const show = (e: CalEvent) => rerender(<QueryClientProvider client={queryClient}><RsvpPanel event={e} /><button type="button">Elsewhere</button></QueryClientProvider>);
    show(event);
    screen.getByLabelText(/Your name/).focus();
    show(partiful);
    expect(document.activeElement).toBe(screen.getByRole("complementary"));
    show(event);
    screen.getByRole("button", { name: "Elsewhere" }).focus();
    show(partiful);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Elsewhere" }));
  });

  it("a member's refused tap asks for the event again too", async () => {
    fake.results = [new Error("RSVPs for this event are on Partiful."), { status: null, plusOnes: 0, waitlisted: false }];
    const { queryClient } = renderWithQueries(<RsvpPanel event={event} member />, [[["rsvps", "event", "evt1"], { status: null, plusOnes: 0, waitlisted: false }]]);
    const again = vi.spyOn(queryClient, "invalidateQueries");
    fireEvent.click(screen.getByRole("button", { name: "Going" }));
    expect((await screen.findByRole("alert")).textContent).toBe("RSVPs for this event are on Partiful.");
    expect(again).toHaveBeenCalledWith({ queryKey: ["cal"] });
  });
});

describe("who it's for, on the panel and the list (SYE-54)", () => {
  const members = { ...event, title: "North Brooklyn Coffee Connection", access: { kind: "members" as const, memberPrice: null, guestPrice: null } };
  const ticketed = { ...event, access: { kind: "ticketed" as const, memberPrice: "$30", guestPrice: "$45" } };
  const guests = { ...event, access: { kind: "guests" as const, memberPrice: null, guestPrice: null } };

  it("a members' event: its constellation, Join to attend for a visitor, and no guest form", () => {
    const { unmount } = renderWithQueries(<RsvpPanel event={members} signedIn={false} />);
    expect(screen.getByText("Included, North Brooklyn constellation")).toBeTruthy();
    expect(screen.getByText("Members only")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Join to attend/ }).getAttribute("href")).toBe("/join");
    expect(screen.queryByLabelText(/Your name/)).toBeNull();
    expect(screen.getByRole("link", { name: "Log in" })).toBeTruthy();
    unmount();
    // A member answers as herself, with no Join button.
    const seeded = [["rsvps", "event", "evt1"], { status: "GOING", plusOnes: 0, waitlisted: false }] as [unknown[], unknown];
    fake.results = Array.from({ length: 6 }, () => seeded[1]);
    renderWithQueries(<RsvpPanel event={members} member />, [seeded]);
    expect(screen.queryByRole("link", { name: /Join to attend/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Going" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("a members' event with an outside RSVP gives a visitor no link there, and a member keeps it", () => {
    const partiful = { ...members, rsvp: { place: "partiful" as const, url: "https://partiful.com/e/abc", lumaId: null } };
    const { unmount } = renderWithQueries(<RsvpPanel event={partiful} signedIn={false} />);
    expect(screen.queryByText(/RSVPs for this event are on Partiful/)).toBeNull();
    expect(screen.getByRole("link", { name: /Join to attend/ })).toBeTruthy();
    unmount();
    renderWithQueries(<RsvpPanel event={partiful} member />);
    expect(screen.getByText(/RSVPs for this event are on Partiful/)).toBeTruthy();
  });

  it("a ticketed event: the prices as typed and Tickets open soon, with no button to a checkout that doesn't exist", () => {
    renderWithQueries(<RsvpPanel event={ticketed} />);
    expect(screen.getByText("Member price $30")).toBeTruthy();
    expect(screen.getByText("Guest price $45")).toBeTruthy();
    expect(screen.getByText("Tickets open soon.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /ticket/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /ticket/i })).toBeNull();
    expect(screen.queryByLabelText(/Your name/)).toBeNull();
  });

  it("a ticketed event takes no answer from a member either, until tickets exist", () => {
    renderWithQueries(<RsvpPanel event={ticketed} member />);
    expect(screen.getByText("Tickets open soon.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Going" })).toBeNull();
    expect(screen.queryByText(/Loading your RSVP/)).toBeNull();
  });

  it("paid at the door (SYE-69): the prices as typed, Pay at the door, and the guest RSVP and a member's answer kept; the list still says Ticketed", () => {
    const door = { ...event, access: { kind: "ticketed" as const, memberPrice: "$15", guestPrice: "$30", atDoor: true as const } };
    const { unmount } = renderWithQueries(<RsvpPanel event={door} signedIn={false} />);
    expect(screen.getByText("Member price $15")).toBeTruthy();
    expect(screen.getByText("Guest price $30")).toBeTruthy();
    expect(screen.getByText("Pay at the door.")).toBeTruthy();
    expect(screen.queryByText("Tickets open soon.")).toBeNull();
    expect(screen.getByLabelText(/Your name/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /ticket|pay/i })).toBeNull();
    unmount();
    const seeded = [["rsvps", "event", "evt1"], { status: null, plusOnes: 0, waitlisted: false }] as [unknown[], unknown];
    const { unmount: gone } = renderWithQueries(<RsvpPanel event={door} member />, [seeded]);
    expect(screen.getByRole("button", { name: "Going" })).toBeTruthy();
    gone();
    renderWithQueries(<EventList events={[{ ...door, uid: "b", slug: "b" }]} />);
    expect(screen.getByText("Ticketed")).toBeTruthy();
  });

  it("a blank price is left out, never filled in", () => {
    renderWithQueries(<RsvpPanel event={{ ...ticketed, access: { ...ticketed.access, guestPrice: null } }} />);
    expect(screen.getByText("Member price $30")).toBeTruthy();
    expect(screen.queryByText(/Guest price/)).toBeNull();
  });

  it("an event open to guests says so and keeps the guest RSVP; one that says nothing shows no such block", () => {
    const { unmount } = renderWithQueries(<RsvpPanel event={guests} />);
    expect(screen.getByText("Come as a guest")).toBeTruthy();
    expect(screen.getByLabelText(/Your name/)).toBeTruthy();
    unmount();
    renderWithQueries(<RsvpPanel event={event} />);
    expect(screen.queryByText("Who it’s for")).toBeNull();
    expect(screen.getByLabelText(/Your name/)).toBeTruthy();
  });

  it("the list marks each one in a word", () => {
    renderWithQueries(<EventList events={[{ ...members, uid: "a", slug: "a" }, { ...ticketed, uid: "b", slug: "b" }, { ...guests, uid: "c", slug: "c" }, { ...event, uid: "d", slug: "d" }]} />);
    expect(screen.getByText("Included for members")).toBeTruthy();
    expect(screen.getByText("Ticketed")).toBeTruthy();
    expect(screen.getByText("Guests welcome")).toBeTruthy();
  });
});

describe("a place on the waitlist that has run its course", () => {
  it("lets a member leave the waitlist after a spot opened, with Going open to her too", async () => {
    const data = { status: null, plusOnes: 0, waitlisted: true };
    fake.results = Array.from({ length: 6 }, () => data);
    renderWithQueries(<RsvpPanel event={event} member />, [[["rsvps", "event", "evt1"], data]]);
    expect((screen.getByRole("button", { name: "Going" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Leave the waitlist" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["setMemberWaitlistFn", { eventId: "evt1", on: false }]));
  });

  it("forgets a guest's place on this device once she is going, so a later Can't go doesn't bring it back", async () => {
    window.localStorage.setItem("twc-waitlist:evt1", "rosa@x.test");
    renderWithQueries(<RsvpPanel event={event} />);
    fireEvent.click(await screen.findByRole("button", { name: "Change my RSVP" }));
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: "Rosa" } });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: "rosa@x.test" } });
    replies = [Response.json({ uid: "r1", status: "GOING", plusOnes: 0 }), Response.json({ uid: "r1", status: "NOT_GOING", plusOnes: 0 })];
    fireEvent.click(screen.getByRole("button", { name: "Send my RSVP" }));
    expect(await screen.findByText("You’re going. See you there!", { selector: "p.font-display" })).toBeTruthy();
    expect(window.localStorage.getItem("twc-waitlist:evt1")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Change my RSVP" }));
    fireEvent.click(screen.getByLabelText("Can’t go"));
    fireEvent.click(screen.getByRole("button", { name: "Update my RSVP" }));
    expect(await screen.findByText("Thanks for letting us know.", { selector: "p.font-display" })).toBeTruthy();
  });
});

describe("tickets sold here (SYE-79)", () => {
  /** What her answer reads as, for the panel and every later read. */
  const holding = (data: object) => {
    const seeded = { status: null, plusOnes: 0, waitlisted: false, ...data };
    fake.results = Array.from({ length: 4 }, () => seeded);
    return [["rsvps", "event", "evt1"], seeded] as [unknown[], unknown];
  };

  it("shows a member the ticket she holds instead of selling her another, and takes her back after a Can't go", async () => {
    const { unmount } = renderWithQueries(<RsvpPanel event={onSale} member signedIn />, [holding({ status: "GOING", ticket: true })]);
    expect(screen.getByText("You’re going. See you there!", { selector: "p.font-display" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Get tickets" })).toBeNull();
    unmount();
    const out = renderWithQueries(<RsvpPanel event={onSale} member signedIn />, [holding({ status: "NOT_GOING", ticket: true })]);
    fireEvent.click(screen.getByRole("button", { name: "I can go after all" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["setRsvpFn", { eventId: "evt1", status: "GOING" }]));
    out.unmount();
    renderWithQueries(<RsvpPanel event={onSale} member signedIn />, [holding({})]);
    expect(screen.getByRole("button", { name: "Get tickets" })).toBeTruthy();
  });

  it("shows her ticket, and its way back, once online sales are switched off", async () => {
    const soon = { ...event, access: { kind: "ticketed" as const, memberPrice: "$30", guestPrice: null } };
    renderWithQueries(<RsvpPanel event={soon} member signedIn />, [holding({ status: "NOT_GOING", ticket: true })]);
    fireEvent.click(screen.getByRole("button", { name: "I can go after all" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["setRsvpFn", { eventId: "evt1", status: "GOING" }]));
  });

  it("a member who was going before the tickets keeps her answer and its way out, and is sold nothing on top", async () => {
    renderWithQueries(<RsvpPanel event={onSale} member signedIn />, [holding({ status: "GOING" })]);
    expect(screen.getByText("You’re going. See you there!", { selector: "p.font-display" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Get tickets" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "I can’t go" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["setRsvpFn", { eventId: "evt1", status: "NOT_GOING" }]));
    cleanup();
    // A Maybe holds no seat: it stands, and a ticket is offered beside it.
    renderWithQueries(<RsvpPanel event={onSale} member signedIn />, [holding({ status: "MAYBE" })]);
    expect(screen.getByRole("button", { name: "I can’t go" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Get tickets" })).toBeTruthy();
    cleanup();
    const soon = { ...event, access: { kind: "ticketed" as const, memberPrice: "$30", guestPrice: null } };
    renderWithQueries(<RsvpPanel event={soon} member signedIn />, [holding({ status: "GOING" })]);
    expect(screen.getByRole("button", { name: "I can’t go" })).toBeTruthy();
  });

  it("never says she can't go for a Can't go a refund left; only for the one she just gave", async () => {
    renderWithQueries(<RsvpPanel event={onSale} member signedIn />, [holding({ status: "NOT_GOING" })]);
    expect(screen.getByText("You’re not on the list for this event.")).toBeTruthy();
    expect(screen.queryByText("You said you can’t go.")).toBeNull();
    expect(screen.getByRole("button", { name: "Get tickets" })).toBeTruthy();
  });

  it("says a full event is sold out instead of offering a payment page that would refuse", () => {
    renderWithQueries(<RsvpPanel event={{ ...onSale, spotsLeft: 0 }} signedIn={false} />);
    expect(screen.getByText("This event is sold out.")).toBeTruthy();
    expect(screen.queryByRole("form", { name: /Get tickets/ })).toBeNull();
  });

  const onSale = { ...event, access: { kind: "ticketed" as const, memberPrice: "$30", guestPrice: "$45", memberCents: 3000, guestCents: 4500, online: true as const } };
  const opened = () => Response.json({ url: "https://checkout.stripe.test/c/cs_1", ticket: "t-0000000000000001" });

  it("offers a visitor a guest ticket with her name and address, checked here first, and opens Stripe's page", async () => {
    const go = vi.fn();
    renderWithQueries(<GetTickets event={onSale} signedIn={false} go={go} />);
    expect(screen.queryByText("Tickets open soon.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Get a ticket, $45" }));
    const name = await screen.findByLabelText(/Name/);
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByLabelText(/Email/).getAttribute("aria-invalid")).toBe("true");
    expect(posts).toEqual([]);
    fireEvent.change(name, { target: { value: " Vera " } });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: "vera@x.test" } });
    replies = [opened()];
    fireEvent.click(screen.getByRole("button", { name: "Get a ticket, $45" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("https://checkout.stripe.test/c/cs_1"));
    expect(posts).toEqual([{ url: "/api/tickets/evt1/checkout", body: { name: "Vera", email: "vera@x.test" } }]);
  });

  it("lets a signed-in buyer buy as herself with one button, and says the server's refusal with Try again only when it can help", async () => {
    const go = vi.fn();
    renderWithQueries(<GetTickets event={onSale} signedIn go={go} />);
    expect(screen.queryByLabelText(/Email/)).toBeNull();
    replies = [refused(409, "TICKET_EXISTS", "You already have a ticket to this event.")];
    fireEvent.click(screen.getByRole("button", { name: "Get tickets" }));
    expect(await screen.findByText("You already have a ticket to this event.", { selector: "p:not([role])" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    replies = [refused(503, "UNAVAILABLE", "We couldn't open the payment page just now. Please try again."), opened()];
    fireEvent.click(screen.getByRole("button", { name: "Get tickets" }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(go).toHaveBeenCalledTimes(1));
    expect(posts.map((p) => p.body)).toEqual([{}, {}, {}]);
  });

  it("says a ticket isn't refunded for her own Can't go, and where to write, to a visitor and a member alike", () => {
    for (const signedIn of [false, true]) {
      renderWithQueries(<GetTickets event={onSale} signedIn={signedIn} />);
      expect(screen.getByText(/Tickets aren’t refunded when you can’t go/)).toBeTruthy();
      expect(screen.getByRole("link", { name: "info@thewomenscollective.club" }).getAttribute("href")).toBe("mailto:info@thewomenscollective.club");
      cleanup();
    }
  });

  it("sends a visitor to log in when there is no guest price", () => {
    renderWithQueries(<GetTickets event={{ ...onSale, access: { ...onSale.access, guestPrice: null, guestCents: undefined } }} signedIn={false} />);
    expect(screen.getByText(/Tickets to this event are for members/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("puts the buying in the panel instead of Tickets open soon, and Stripe's return in its place", () => {
    renderWithQueries(<RsvpPanel event={onSale} signedIn={false} />);
    expect(screen.queryByText("Tickets open soon.")).toBeNull();
    expect(screen.getByRole("form", { name: "Get tickets to Supper club" })).toBeTruthy();
    cleanup();
    renderWithQueries(<RsvpPanel event={onSale} business="rosa-studio" signedIn={false} />);
    expect(screen.queryByRole("form", { name: /Get tickets/ })).toBeNull();
  });

  it("asks how her ticket stands until it is saved, then says she is going", async () => {
    const answers = ["confirming", "confirmed"];
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      asked.push(url);
      return Response.json({ status: answers.shift() ?? "confirmed" });
    }));
    renderWithQueries(<RsvpPanel event={onSale} ticket="t-0000000000000001" />);
    expect(await screen.findByText("Payment received. We’re saving your seat…")).toBeTruthy();
    expect(await screen.findByText("You’re going. Your ticket is in your email.", undefined, { timeout: TICKET_POLL_MS + 2_000 })).toBeTruthy();
    expect(asked[0]).toBe("/api/tickets/t-0000000000000001");
    expect(screen.queryByRole("form", { name: /Get tickets/ })).toBeNull();
  });

  it("shows how her ticket stands after sales close or the event ends or is cancelled, and never calls a refund still owed done", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ status: "confirmed" })));
    const closedSales = { ...onSale, access: { ...onSale.access, online: undefined } };
    for (const shown of [closedSales, { ...onSale, status: "CANCELLED" as const }, { ...onSale, startTime: "2020-01-01T18:00:00Z", endTime: "2020-01-01T20:00:00Z" }]) {
      renderWithQueries(<RsvpPanel event={shown} ticket="t-0000000000000001" />);
      expect(await screen.findByText("You’re going. Your ticket is in your email.")).toBeTruthy();
      cleanup();
    }
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ status: "refunding" })));
    renderWithQueries(<TicketReturn ticket="t-0000000000000002" />);
    expect(await screen.findByText(/Your ticket is being refunded in full, so you don’t have a seat\. We’ll email you when it’s done/)).toBeTruthy();
    expect(screen.queryByText(/was refunded in full/)).toBeNull();
  });
});
