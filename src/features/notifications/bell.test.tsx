// @vitest-environment jsdom
// The bell (TWCN-19): her unread count on the button, her newest notifications as links to where they happened, opening
// one marks it read, Mark all read the rest, and a way to her settings.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { fake } from "@/test/fake-fns";
import { renderWithQueries } from "@/test/dom";
import type { BellView } from "./types";

vi.mock("./fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { NotificationBell } from "./Bell";
import { bellQuery } from "./queries";

const at = Date.UTC(2026, 11, 9, 15);
const bell = (over: Partial<BellView> = {}): BellView => ({
  unread: 1,
  items: [
    { id: 2, group: "events", label: "Events", text: "An event you said you’d come to has new details.", link: "/account#events", at, read: false },
    { id: 1, group: "messages", label: "Someone wrote to you", text: "You have a new message through your profile.", link: "/account#leads", at: at - 60_000, read: true },
  ],
  ...over,
});

afterEach(() => {
  cleanup();
  fake.reset();
});

describe("the bell", () => {
  it("says how many are unread, and lists her newest as links to where they happened", async () => {
    fake.results.push(bell());
    renderWithQueries(<NotificationBell />);
    const button = await screen.findByRole("button", { name: "Notifications, 1 unread" });
    fireEvent.click(button);
    const first = await screen.findByRole("link", { name: /has new details/ });
    expect(first.getAttribute("href")).toBe("/account#events");
    expect(first.textContent).toContain("(unread)");
    expect(screen.getByRole("link", { name: /new message through your profile/ }).getAttribute("href")).toBe("/account#leads");
    expect(screen.getByRole("link", { name: "Notification settings" }).getAttribute("href")).toBe("/account/notifications");
  });

  it("marks one read when she opens it, and the rest with Mark all read", async () => {
    fake.results.push(bell({ unread: 2, items: bell().items.map((i) => ({ ...i, read: false })) }));
    renderWithQueries(<NotificationBell />);
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 2 unread" }));
    fake.results.push(bell());
    fireEvent.click(await screen.findByRole("link", { name: /has new details/ }));
    await waitFor(() => expect(fake.calls).toContainEqual(["markBellReadFn", { ids: [2] }]));
    await screen.findByRole("button", { name: "Notifications, 1 unread" });
    fireEvent.click(screen.getByRole("button", { name: "Notifications, 1 unread" }));
    fake.results.push(bell({ unread: 0, items: bell().items.map((i) => ({ ...i, read: true })) }));
    const all = await screen.findByRole("button", { name: "Mark all read" });
    all.focus();
    fireEvent.click(all);
    await waitFor(() => expect(fake.calls).toContainEqual(["markBellReadFn", { all: true }]));
    await screen.findByRole("button", { name: "Notifications" });
    // The button leaves with nothing left to mark: focus goes to the panel's heading, not the page's body (TWCN-21, MEM-1).
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Notifications" }));
  });

  it("says so when Mark all read fails, and lets her try again", async () => {
    fake.results.push(bell());
    renderWithQueries(<NotificationBell />);
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    fake.results.push(new Error("no"));
    fireEvent.click(await screen.findByRole("button", { name: "Mark all read" }));
    expect((await screen.findByRole("alert")).textContent).toBe("We couldn’t mark them read. Please try again.");
    fake.results.push(bell({ unread: 0, items: bell().items.map((i) => ({ ...i, read: true })) }));
    fireEvent.click(screen.getByRole("button", { name: "Mark all read" }));
    await screen.findByRole("button", { name: "Notifications" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("goes back to the section when its link is already the address", async () => {
    window.history.replaceState(null, "", "/account#events");
    const section = Object.assign(document.createElement("section"), { id: "events", scrollIntoView: vi.fn() });
    document.body.append(section);
    fake.results.push(bell());
    renderWithQueries(<NotificationBell />);
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    fireEvent.click(await screen.findByRole("link", { name: /has new details/ }));
    expect(section.scrollIntoView).toHaveBeenCalledTimes(1);
    // Another section's link is the router's to follow.
    fireEvent.click(screen.getByRole("button", { name: "Notifications, 1 unread" }));
    fireEvent.click(await screen.findByRole("link", { name: /new message through your profile/ }));
    expect(section.scrollIntoView).toHaveBeenCalledTimes(1);
    section.remove();
    window.history.replaceState(null, "", "/");
  });

  it("keeps a link's search, such as an event's calendar", async () => {
    fake.results.push(bell({ items: [{ id: 3, group: "events", label: "Events", text: "An event you said you’d come to was cancelled.", link: "/events/e%201?business=studio", at, read: false }] }));
    renderWithQueries(<NotificationBell />);
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    expect((await screen.findByRole("link", { name: /was cancelled/ })).getAttribute("href")).toBe("/events/e%201?business=studio");
  });

  it("says what kind of news each is and when it came, and lands only the unread she hasn’t seen", async () => {
    fake.results.push(bell());
    renderWithQueries(<NotificationBell />);
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    const fresh = await screen.findByRole("link", { name: /^Events An event you said/ });
    expect(fresh.querySelector("time")!.getAttribute("datetime")).toBe(new Date(at).toISOString());
    expect(fresh.hasAttribute("data-landing")).toBe(true);
    expect(screen.getByRole("link", { name: /^Someone wrote to you/ }).hasAttribute("data-landing")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Notifications, 1 unread" }));
    await waitFor(() => expect(screen.queryByRole("link", { name: /^Events/ })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Notifications, 1 unread" }));
    expect((await screen.findByRole("link", { name: /^Events/ })).hasAttribute("data-landing")).toBe(false);
  });

  it("swings and is read out when one comes while she is on the page, never for what was there already", async () => {
    fake.results.push(bell());
    const { queryClient } = renderWithQueries(<NotificationBell />);
    const button = await screen.findByRole("button", { name: "Notifications, 1 unread" });
    expect(button.querySelector(".air-bell-swing")).toBeNull();
    expect(screen.queryByText(/^New notification/)).toBeNull();
    const next = { id: 9, group: "payments" as const, label: "Payments and tickets", text: "Your ticket is confirmed.", link: "/account#events", at: at + 60_000, read: false };
    act(() => { queryClient.setQueryData(bellQuery.queryKey, bell({ unread: 2, items: [next, ...bell().items] })); });
    expect(await screen.findByText("New notification, 2 unread: Your ticket is confirmed.")).toBeTruthy();
    expect(button.querySelector(".air-bell-swing")).toBeTruthy();
  });

  it("says so when there is nothing yet", async () => {
    fake.results.push({ unread: 0, items: [] });
    renderWithQueries(<NotificationBell />);
    fireEvent.click(await screen.findByRole("button", { name: "Notifications" }));
    expect(await screen.findByText(/Nothing yet/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Mark all read" })).toBeNull();
  });
});
