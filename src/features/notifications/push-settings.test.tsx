// @vitest-environment jsdom
// Account → Notifications' browser push section (TWCN-19, PR 4): nothing while push is off; the iPhone's Add to Home
// Screen step; turning this device on (the browser's prompt, then the server) and off; a group's "Notify my devices"
// box only once this device is on; her devices with a remove button.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { fake } from "@/test/fake-fns";
import { renderWithQueries } from "@/test/dom";
import type { PushView } from "./types";

vi.mock("./fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
const browser = vi.hoisted(() => ({ supported: true, blocked: false, endpoint: null as string | null }));
vi.mock("./push-client", () => ({
  pushSupported: () => browser.supported,
  pushBlocked: () => browser.blocked,
  currentSubscription: vi.fn(async () => (browser.endpoint ? { endpoint: browser.endpoint } : null)),
  turnOnPush: vi.fn(async () => {
    browser.endpoint = "https://fcm.googleapis.com/fcm/send/here";
    return { endpoint: browser.endpoint, keys: { p256dh: "p", auth: "a" }, label: "Chrome on Mac" };
  }),
  turnOffPush: vi.fn(async () => {
    const was = browser.endpoint;
    browser.endpoint = null;
    return was;
  }),
}));

import { PushBox, PushSettings } from "./PushSettings";
import { turnOffPush, turnOnPush } from "./push-client";

const HERE = "https://fcm.googleapis.com/fcm/send/here";
const device = (id: number, endpoint: string, label = "Chrome on Mac") => ({ id, endpoint, label, createdAt: Date.parse("2026-12-09T12:00:00Z"), lastSuccessAt: null });
const view = (over: Partial<PushView> = {}): PushView => ({
  publicKey: "KEY", member: true, devices: [],
  groups: [{ group: "messages", label: "Someone wrote to you", push: true }, { group: "events", label: "Events", push: false }],
  adminGroups: [], ...over,
});

/** The section, and the boxes the preferences page puts beside two groups' bell boxes. */
const Page = () => (
  <>
    <span id="m">Someone wrote to you</span><PushBox group="messages" describedBy="m" />
    <span id="e">Events</span><PushBox group="events" describedBy="e" />
    <PushSettings />
  </>
);
const box = (name: string) => screen.findByRole("checkbox", { name: "Notify my devices", description: name });

beforeEach(() => {
  Object.assign(browser, { supported: true, blocked: false, endpoint: null });
});
afterEach(() => {
  cleanup();
  fake.reset();
  vi.clearAllMocks();
});

describe("Notifications on this device", () => {
  it("shows nothing while push is off on the server", async () => {
    fake.results.push(view({ publicKey: null }));
    const { container } = renderWithQueries(<Page />);
    await waitFor(() => expect(fake.calls).toEqual([["pushFn"]]));
    expect(container.textContent).toBe("Someone wrote to youEvents");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("says what iPhone needs, and turns this device on: the browser's prompt, then the server", async () => {
    fake.results.push(view());
    renderWithQueries(<Page />);
    expect(await screen.findByText(/add this site to your Home Screen first/)).toBeTruthy();
    expect(screen.getByText(/iOS 16\.4 or later/)).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    fake.results.push(view({ devices: [device(7, HERE)] }));
    fireEvent.click(await screen.findByRole("button", { name: "Turn on notifications on this device" }));
    expect(await screen.findByRole("button", { name: "Turn off on this device" })).toBeTruthy();
    expect(turnOnPush).toHaveBeenCalledWith("KEY");
    expect(fake.calls).toContainEqual(["subscribePushFn", { endpoint: HERE, keys: { p256dh: "p", auth: "a" }, label: "Chrome on Mac" }]);
    expect(screen.getByText("Chrome on Mac (this device)")).toBeTruthy();
    expect(((await box("Someone wrote to you")) as HTMLInputElement).checked).toBe(true);
    expect(((await box("Events")) as HTMLInputElement).checked).toBe(false);
  });

  it("says so when the browser doesn't allow it, and sends nothing", async () => {
    vi.mocked(turnOnPush).mockResolvedValueOnce("denied");
    fake.results.push(view());
    renderWithQueries(<Page />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn on notifications on this device" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Your browser didn’t allow notifications for this site.");
    expect(fake.calls).toEqual([["pushFn"]]);
  });

  it("on this device: a box per group, and turning it off unsubscribes, tells the server and takes the boxes away", async () => {
    browser.endpoint = HERE;
    fake.results.push(view({ devices: [device(7, HERE)] }));
    renderWithQueries(<Page />);
    const events = await box("Events");
    fake.results.push(view({ devices: [device(7, HERE)], groups: [{ group: "messages", label: "Someone wrote to you", push: true }, { group: "events", label: "Events", push: true }] }));
    fireEvent.click(events);
    await waitFor(async () => expect(((await box("Events")) as HTMLInputElement).checked).toBe(true));
    expect(fake.calls).toContainEqual(["setPushPrefFn", { group: "events", push: true }]);
    fake.results.push(view());
    fireEvent.click(screen.getByRole("button", { name: "Turn off on this device" }));
    expect(await screen.findByRole("button", { name: "Turn on notifications on this device" })).toBeTruthy();
    expect(turnOffPush).toHaveBeenCalled();
    expect(fake.calls).toContainEqual(["removePushFn", { endpoint: HERE }]);
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
  });

  it("lists her devices with a remove button each", async () => {
    browser.endpoint = HERE;
    fake.results.push(view({ devices: [device(7, HERE), device(8, "https://web.push.apple.com/x", "Safari on iPhone")] }));
    renderWithQueries(<Page />);
    fake.results.push(view({ devices: [device(7, HERE)] }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove Safari on iPhone" }));
    await waitFor(() => expect(screen.queryByText("Safari on iPhone")).toBeNull());
    expect(fake.calls).toContainEqual(["removePushFn", { id: 8 }]);
    expect(turnOffPush).not.toHaveBeenCalled();
  });

  it("says when this browser can't, or has blocked the site", async () => {
    browser.supported = false;
    fake.results.push(view());
    renderWithQueries(<Page />);
    expect(await screen.findByText("This browser can’t show notifications from a website.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    Object.assign(browser, { supported: true, blocked: true });
    fake.results.push(view());
    renderWithQueries(<Page />);
    expect(await screen.findByText(/Notifications are blocked for this site/)).toBeTruthy();
  });
});
