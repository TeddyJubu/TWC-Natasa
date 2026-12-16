// @vitest-environment jsdom
// Account → Notifications (TWCN-19): required groups read as always on with their reason, a choice goes to the server
// and the page shows its answer, an admin sees her own copies, the newsletter as it stands.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { fake } from "@/test/fake-fns";
import { renderWithQueries } from "@/test/dom";
import { DEFAULTS, groupRings } from "./catalogue";
import type { GroupView, NotificationsView } from "./types";

vi.mock("./fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/weekly/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { AirShell } from "@/features/account/AirShell";
import { NotificationPrefs } from "./NotificationPrefs";

const row = (group: GroupView["group"], over: Partial<GroupView> = {}): GroupView => ({
  group, label: DEFAULTS[group].label, about: DEFAULTS[group].about, required: DEFAULTS[group].required?.reason ?? null,
  email: DEFAULTS[group].email, modes: DEFAULTS[group].required ? ["now"] : [...DEFAULTS[group].modes], chosen: false,
  inApp: !groupRings(group) ? null : DEFAULTS[group].required ? true : DEFAULTS[group].inApp, ...over,
});
const view = (over: Partial<NotificationsView> = {}): NotificationsView => ({
  member: true, groups: [row("security"), row("payments"), row("messages"), row("events")], admin: null, newsletter: "on", ...over,
});

afterEach(() => {
  cleanup();
  fake.reset();
});

describe("Account → Notifications", () => {
  it("shows a required group as always on, with why, and no choice", async () => {
    fake.results.push(view(), { offered: false, on: true });
    renderWithQueries(<NotificationPrefs />);
    const payments = (await screen.findByText(DEFAULTS.payments.label)).closest(".air-mrow") as HTMLElement;
    expect(within(payments).getByText("Always on")).toBeTruthy();
    expect(within(payments).getByText(DEFAULTS.payments.required!.reason)).toBeTruthy();
    expect(within(payments).queryByRole("combobox")).toBeNull();
    expect(screen.getByText(/You get the club’s newsletter/)).toBeTruthy();
  });

  it("sends her choice for a group and shows the server's answer", async () => {
    fake.results.push(view(), { offered: false, on: true });
    renderWithQueries(<NotificationPrefs />);
    const trigger = await screen.findByRole("combobox", { name: DEFAULTS.messages.label });
    fake.results.push(view({ groups: [row("security"), row("payments"), row("messages", { email: "off", chosen: true }), row("events")] }));
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("option", { name: "No email" }));
    await waitFor(() => expect(screen.getByRole("combobox", { name: DEFAULTS.messages.label }).textContent).toContain("No email"));
    expect(fake.calls).toContainEqual(["setNotificationPrefFn", { group: "messages", email: "off" }]);
  });

  it("sends her bell choice for a group from its own box", async () => {
    fake.results.push(view(), { offered: false, on: true });
    renderWithQueries(<NotificationPrefs />);
    const boxes = await screen.findAllByRole("checkbox", { name: "Show on the bell" });
    const messages = boxes.find((b) => b.getAttribute("aria-describedby") === screen.getByText(DEFAULTS.messages.label).id)!;
    expect((messages as HTMLInputElement).checked).toBe(true);
    fake.results.push(view({ groups: [row("security"), row("payments"), row("messages", { inApp: false }), row("events")] }));
    fireEvent.click(messages);
    await waitFor(() => expect(fake.calls).toContainEqual(["setNotificationPrefFn", { group: "messages", inApp: false }]));
    expect(screen.getAllByRole("checkbox", { name: "Show on the bell" })).toHaveLength(2);
  });

  // SET-01: the groups arrive after the page paints, so skeleton rows hold their room, as many as a reader of her kind gets.
  it.each([
    ["before she is a member", { signedIn: true, member: false, admin: false, declined: false }, 7],
    ["for a member", { signedIn: true, member: true, admin: false, declined: false }, 11],
    ["for an admin", { signedIn: true, member: true, admin: true, declined: false }, 19],
  ])("holds the groups' room with skeleton rows while they load, %s", async (_who, viewer, rows) => {
    fake.results.push(new Promise(() => {}) as never);
    const { container } = renderWithQueries(<NotificationPrefs />, [[["viewer"], viewer]]);
    expect(container.querySelectorAll(".ui-skel__row")).toHaveLength(rows);
    expect(await screen.findByText("Loading your notification settings…")).toBeTruthy();
    expect(screen.queryByText(DEFAULTS.security.label)).toBeNull();
  });

  it("tells a pending account she gets only what's needed", async () => {
    fake.results.push(view({ member: false, groups: [row("security")] }));
    renderWithQueries(<NotificationPrefs />);
    expect(await screen.findByText(/Until you’re a member/)).toBeTruthy();
  });

  it("its account menu leads back to the cards on /account, which this page doesn't hold, and marks Notifications as here", () => {
    renderWithQueries(<AirShell page="/account/notifications" admin={false} name="Ana" catalogueNumber={1}><main /></AirShell>);
    const menu = screen.getByRole("navigation", { name: "My account", hidden: true });
    const links = within(menu).getAllByRole("link", { hidden: true });
    for (const a of links.filter((l) => l.textContent !== "Notifications")) expect(a.getAttribute("href")).toMatch(/^\/account#/);
    expect(links.find((l) => l.textContent === "Notifications")!.getAttribute("aria-current")).toBe("page");
  });

  it("shows an admin her own copies beside the club inbox", async () => {
    fake.results.push(view({ admin: { clubInbox: true, groups: [row("admin_money", { required: null, email: "off" })] } }), { offered: false, on: true });
    renderWithQueries(<NotificationPrefs />);
    expect(await screen.findByText(/The club inbox gets every admin alert/)).toBeTruthy();
    expect(screen.getByRole("combobox", { name: DEFAULTS.admin_money.label })).toBeTruthy();
  });
});
