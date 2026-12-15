// @vitest-environment jsdom
// An admin's /account is her admin account, not a member profile (owner's decision, 2026-12-15): the admin frame, her
// portrait and name, the members' calendar feed and Account settings, and none of the member cards.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Profile } from "@/features/members/queries";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";

const auth = vi.hoisted(() => ({ listAccounts: vi.fn(), changePassword: vi.fn(), deleteUser: vi.fn(), signOut: vi.fn() }));
// The unsaved-changes blocker's options, last render first.
const blocker = vi.hoisted(() => ({ opts: undefined as { disabled?: boolean } | undefined }));

vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/calendar-feed/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/billing/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/guestbook/fns", () => {
  const own = { visibility: "members", open: true, pending: [], approved: [], declined: [] };
  return { ownGuestbookFn: async () => own, decideGuestbookNoteFn: async () => own, setGuestbookVisibilityFn: async () => own };
});
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
vi.mock("@/app/auth-client", () => ({ getAuthClient: async () => auth }));
vi.mock("@/features/admin/waiting", () => ({ useWaitingCounts: () => ({}), useMailOn: () => false }));
vi.mock("@/features/notifications/Bell", () => ({ NotificationBell: () => null }));
vi.mock("@/features/eve/EveLauncher", () => ({ EveLauncher: () => <aside aria-label="Eve" />, EveBarButton: () => <span>Eve button</span> }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useBlocker: (opts: { disabled?: boolean }) => { blocker.opts = opts; return { status: "idle" }; } }));

import { Route } from "@/routes/_authenticated/account";
import { AirShell } from "./AirShell";

vi.spyOn(Route, "useRouteContext").mockReturnValue({ user: { id: "u1", email: "natasa@example.test" } } as never);
const Page = Route.options.component as React.ComponentType;
beforeEach(() => { auth.listAccounts.mockResolvedValue({ data: [{ providerId: "credential" }], error: null }); });
afterEach(() => { cleanup(); fake.reset(); vi.clearAllMocks(); });

const profile: Profile = {
  id: "u1", full_name: "Nataša Example", role_title: "", business: "", neighborhood: null, specialty: "", bio: "", looking_for: "", website: "",
  avatar_path: null, business_logo_url: null, directory_visible: false, public_profile: false, status: "pending", catalogue_number: null,
  member_since: null, card_color: "mustard", tier: "member", founding: false, ambassador: false, currently: "", created_at: "", updated_at: "",
};

const noBilling = { enabled: true, status: "none", payLink: null, cardSaved: false, portal: false };

function renderAs(secondFactor: "on" | "set-up" | "sign-in-again" | undefined, over: Partial<Profile> = {}, billing: object = noBilling) {
  return renderWithQueries(<Page />, [
    [["viewer"], { signedIn: true, member: false, admin: secondFactor === "on", declined: false, ...(secondFactor && { secondFactor }) }],
    [["profile", "u1"], { profile: { ...profile, ...over }, avatarUrl: undefined }],
    [["calendar-feed", "u1"], { on: false, since: null }],
    [["billing", "u1"], billing],
  ]);
}
const sections = () => [...screen.getByRole("main").querySelectorAll("section[id]")].map((s) => s.id);

describe("an admin's /account", () => {
  it("is her admin account in the admin frame: profile, calendar feed and settings, and no member card", () => {
    renderAs("on");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("My account");
    expect(sections()).toEqual(["profile", "calendar-feed", "settings"]);
    expect(screen.getAllByRole("link", { name: "Home" })[0]!.getAttribute("href")).toBe("/admin");
    for (const card of ["Directory card", "Visibility", "Membership", "Headshot session", "Your lexicon", "Guestbook"]) {
      expect(screen.queryByRole("region", { name: card })).toBeNull();
    }
    expect(screen.queryByRole("button", { name: /view directory card/i })).toBeNull();
    expect(screen.queryByText(/verified member|application under review|no application yet/i)).toBeNull();
    expect(screen.getByRole("complementary", { name: "Eve" })).toBeTruthy();
  });

  it("before two-step sign-in, is the same page with the reason and the settings, without Eve or the calendar feed", () => {
    renderAs("set-up");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("My account");
    expect(sections()).toEqual(["profile", "settings"]);
    expect(screen.getByText("Admin pages need two-step sign-in. Set it up below.")).toBeTruthy();
    expect(screen.queryByRole("complementary", { name: "Eve" })).toBeNull();
    expect(screen.queryByText("Eve button")).toBeNull();
  });

  it("changes her name with only that field sent", async () => {
    renderAs("on");
    const card = within(screen.getByRole("region", { name: "Profile" }));
    fireEvent.click(card.getByRole("button", { name: "Change name" }));
    const field = card.getByLabelText("Full name");
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "  Nataša Tuohy " } });
    fake.results = [{ ...profile, full_name: "Nataša Tuohy" }];
    fireEvent.click(card.getByRole("button", { name: "Save name" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["saveProfileFn", { full_name: "Nataša Tuohy" }]));
    expect(await card.findByText("Name saved.")).toBeTruthy();
  });

  it("asks before leaving with a changed name, and not once it is saved or cancelled", () => {
    renderAs("on");
    const card = within(screen.getByRole("region", { name: "Profile" }));
    expect(blocker.opts?.disabled).toBe(true);
    fireEvent.click(card.getByRole("button", { name: "Change name" }));
    expect(blocker.opts?.disabled).toBe(true);
    fireEvent.change(card.getByLabelText("Full name"), { target: { value: "Nataša Tuohy" } });
    expect(blocker.opts?.disabled).toBe(false);
    fireEvent.click(card.getByRole("button", { name: "Cancel" }));
    expect(blocker.opts?.disabled).toBe(true);
  });

  it("keeps the way to her payments when she pays for a membership, and shows nothing when she doesn't", () => {
    renderAs("on", {}, { ...noBilling, status: "active", portal: true });
    const billing = within(screen.getByRole("region", { name: "Membership billing" }));
    expect(billing.getByRole("link", { name: "Payments and membership" }).getAttribute("href")).toBe("/account/billing");
    cleanup();
    renderAs("on");
    expect(screen.queryByRole("region", { name: "Membership billing" })).toBeNull();
  });

  it("keeps her Guestbook while she is listed in the directory, so notes left there still reach her", () => {
    renderAs("on", { status: "approved", catalogue_number: 3, directory_visible: true });
    expect(sections()).toContain("guestbook");
    cleanup();
    renderAs("on");
    expect(sections()).not.toContain("guestbook");
  });

  it("a member still gets the member profile", () => {
    renderAs(undefined);
    expect(screen.queryByRole("heading", { level: 1, name: "My account" })).toBeNull();
    expect(screen.getByRole("region", { name: "Directory card" })).toBeTruthy();
  });
});

describe("the member header's account menu for an admin", () => {
  it("names her account and lists her admin account's cards, then Notifications and Admin", () => {
    renderWithQueries(<AirShell page="/feed" admin name="Nataša Example" catalogueNumber={null}><main /></AirShell>, []);
    expect(screen.getByRole("link", { name: "My account" }).getAttribute("href")).toBe("/account");
    fireEvent.click(screen.getByRole("button", { name: /account menu/ }));
    const nav = screen.getByRole("navigation", { name: "My account" });
    expect(within(nav).getAllByRole("link").map((a) => a.textContent)).toEqual(["Profile", "Members’ calendar", "Account settings", "Notifications", "Admin"]);
  });
});
