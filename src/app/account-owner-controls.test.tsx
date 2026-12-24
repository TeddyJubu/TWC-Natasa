// @vitest-environment jsdom
// /account's owner-only controls that the audit found undriven: the portfolio photo dialog and remove confirm,
// the Guestbook owner's visibility select and decisions, the Monday-email checkbox, and the not-found screen's
// Try again and Sign out buttons.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { chooseValue, renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";

const auth = vi.hoisted(() => ({ listAccounts: vi.fn(), changePassword: vi.fn(), deleteUser: vi.fn(), signOut: vi.fn() }));
const navigate = vi.hoisted(() => vi.fn());
const confirmMock = vi.hoisted(() => vi.fn());
const weekly = vi.hoisted(() => ({
  setting: { offered: true, on: false } as { offered: boolean; on: boolean },
  calls: [] as unknown[],
  fail: null as Error | null,
}));
const notifications = vi.hoisted(() => ({
  view: { member: true, groups: [], admin: null, newsletter: "on" },
  calls: [] as unknown[],
}));

vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/events/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/calendar-feed/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/portfolio/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/guestbook/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/badges/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/market/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/lexicon/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/lexicon-ai/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/weekly/fns", () => ({
  weeklyQuestionFn: async () => null,
  answerWeeklyFn: async () => null,
  profileWeeklyFn: async () => [],
  weeklyEmailFn: async () => weekly.setting,
  setWeeklyEmailFn: async ({ data }: { data: { on: boolean } }) => {
    weekly.calls.push(data);
    if (weekly.fail) throw weekly.fail;
    weekly.setting = { offered: true, on: data.on };
    return weekly.setting;
  },
  adminWeeksFn: async () => null,
  setWeeklyQuestionFn: async () => null,
  removeWeeklyQuestionFn: async () => null,
  removeWeeklyAnswerFn: async () => null,
}));
vi.mock("@/features/notifications/fns", () => ({
  notificationsFn: async () => { notifications.calls.push(["notificationsFn"]); return notifications.view; },
  setNotificationPrefFn: async ({ data }: { data: unknown }) => { notifications.calls.push(["setNotificationPrefFn", data]); return notifications.view; },
  pushFn: async () => null,
  subscribePushFn: async () => null,
  removePushFn: async () => null,
  setPushPrefFn: async () => null,
  bellFn: async () => null,
  markBellReadFn: async () => null,
}));
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
vi.mock("@/app/auth-client", () => ({ getAuthClient: async () => auth }));
vi.mock("@/app/layout/confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/layout/confirm")>()),
  askConfirm: (...args: unknown[]) => Promise.resolve(confirmMock(...args)),
}));
vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs,
  useNavigate: () => navigate,
}));

import { PortfolioBlock } from "@/features/portfolio/PortfolioBlock";
import { GuestbookSection } from "@/features/guestbook/GuestbookSection";
import { NotificationPrefs } from "@/features/notifications/NotificationPrefs";
import { Route as AccountRoute } from "@/routes/_authenticated/account";

const AccountPage = AccountRoute.options.component as React.ComponentType;
vi.spyOn(AccountRoute, "useRouteContext").mockReturnValue({ user: { id: "u1", email: "rosa@example.test" } } as never);

beforeEach(() => {
  localStorage.setItem("twc-youre-in:v1:u1", "1");
  auth.signOut.mockResolvedValue({ data: null, error: null });
  auth.listAccounts.mockResolvedValue({ data: [{ providerId: "credential" }], error: null });
  confirmMock.mockReset();
  weekly.setting = { offered: true, on: false };
  weekly.calls = [];
  weekly.fail = null;
  notifications.calls = [];
});
afterEach(() => {
  cleanup();
  fake.reset();
  vi.clearAllMocks();
  navigate.mockReset();
});

describe("/account portfolio", () => {
  const png = (name = "work.png") => new File(["x"], name, { type: "image/png" });

  it("opens Add a photo, validates file and description, Cancel closes, and Add sends kind, alt and file", async () => {
    Object.assign(URL, { createObjectURL: () => "blob:preview", revokeObjectURL: () => {} });
    renderWithQueries(<PortfolioBlock userId="u1" />, [[["portfolio", "own", "u1"], { open: true, photos: [] }]]);
    fireEvent.click(await screen.findByRole("button", { name: "Add a photo" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a photo" });
    expect(within(dialog).getByRole("button", { name: "Add photo" })).toBeTruthy();

    // Validation: nothing picked, nothing described.
    fireEvent.click(within(dialog).getByRole("button", { name: "Add photo" }));
    expect(within(dialog).getByText("Choose a photo.")).toBeTruthy();
    expect(within(dialog).getByText("Say what the photo shows.")).toBeTruthy();
    expect(fake.calls.filter(([name]) => name === "/api/images")).toEqual([]);

    // Cancel closes without uploading.
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a photo" })).toBeNull());
    expect(fake.calls.filter(([name]) => name === "/api/images")).toEqual([]);

    // Add: pick a file, describe it, and send.
    fireEvent.click(screen.getByRole("button", { name: "Add a photo" }));
    const again = await screen.findByRole("dialog", { name: "Add a photo" });
    fireEvent.change(within(again).getByLabelText("Choose a photo"), { target: { files: [png()] } });
    expect(await within(again).findByText("work.png")).toBeTruthy();
    fireEvent.change(within(again).getByLabelText("What does it show?"), { target: { value: "A white kitchen with marble" } });
    fake.results = [{ open: true, photos: [{ id: 1, url: "/media/avatars/u1/portfolio-1.png", alt: "A white kitchen with marble" }] }];
    fireEvent.click(within(again).getByRole("button", { name: "Add photo" }));
    await waitFor(() => expect(fake.calls.some(([name]) => name === "/api/images")).toBe(true));
    const form = fake.calls.find(([name]) => name === "/api/images")![1] as FormData;
    expect([form.get("kind"), form.get("alt"), (form.get("file") as File).name]).toEqual(["portfolio", "A white kitchen with marble", "work.png"]);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a photo" })).toBeNull());
    expect(await screen.findByRole("img", { name: "A white kitchen with marble" })).toBeTruthy();
  });

  it("asks before removing a photo, and removes it only on yes", async () => {
    const photo = { id: 7, url: "/media/avatars/u1/portfolio-7.png", alt: "A tray of buns" };
    renderWithQueries(<PortfolioBlock userId="u1" />, [[["portfolio", "own", "u1"], { open: true, photos: [photo] }]]);
    const remove = await screen.findByRole("button", { name: "Remove photo: A tray of buns" });
    confirmMock.mockReturnValueOnce(false);
    fireEvent.click(remove);
    await waitFor(() => expect(confirmMock).toHaveBeenCalledWith("Remove “A tray of buns” from your portfolio?", "Remove", true));
    expect(fake.calls.filter(([name]) => name === "removePortfolioPhotoFn")).toEqual([]);
    expect(screen.getByRole("img", { name: "A tray of buns" })).toBeTruthy();

    confirmMock.mockReturnValueOnce(true);
    fake.results = [{ open: true, photos: [] }];
    fireEvent.click(remove);
    await waitFor(() => expect(fake.calls).toContainEqual(["removePortfolioPhotoFn", { id: 7 }]));
    await waitFor(() => expect(screen.queryByRole("img", { name: "A tray of buns" })).toBeNull());
  });
});

describe("/account Guestbook owner controls", () => {
  const note = (id: number, body: string, name: string) => ({ id, body, at: "2026-12-01T12:00:00.000Z", writer: { name } });
  const own = {
    visibility: "members" as const, open: true,
    pending: [note(1, "Waiting words", "Wren")],
    approved: [note(2, "Shown words", "Olive")],
    declined: [note(3, "Declined words", "Cara")],
    written: [{ id: 4, body: "Left words", at: "2026-12-01T12:00:00.000Z", to: "Dora", shown: true }],
  };
  const renderOwn = (data: object = own) => {
    renderWithQueries(<GuestbookSection userId="u1" />, [[["guestbook", "own", "u1"], data]]);
    return screen.findByRole("region", { name: "Guestbook" });
  };

  it("changes who sees the Guestbook from the visibility select", async () => {
    await renderOwn();
    const select = screen.getByRole("combobox", { name: /Who sees your Guestbook/i });
    const updated = { ...own, visibility: "constellation" };
    fake.results = [updated, updated];
    chooseValue(select, "constellation");
    await waitFor(() => expect(fake.calls).toContainEqual(["setGuestbookVisibilityFn", { visibility: "constellation" }]));
    await waitFor(() => expect(screen.getByRole("combobox", { name: /Who sees your Guestbook/i }).textContent).toContain("My constellation only"));
  });

  it("declines a pending note and shows its error alert when the decision fails", async () => {
    await renderOwn();
    const declined = { ...own, pending: [], declined: [...own.declined, own.pending[0]!] };
    fake.results = [declined, declined];
    fireEvent.click(screen.getByRole("button", { name: "Decline: the note from Wren" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["decideGuestbookNoteFn", { id: 1, decision: "decline" }]));
    expect(await screen.findByRole("button", { name: "Show it after all: the note from Wren" })).toBeTruthy();
    cleanup();

    await renderOwn();
    // Refused because its writer has deleted it: the list is read again, and the note is gone from it.
    const gone = { ...own, pending: [] };
    fake.results = [new Error("We couldn’t save that decision."), gone, gone];
    fireEvent.click(screen.getByRole("button", { name: "Decline: the note from Wren" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/couldn’t save that decision/);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Decline: the note from Wren" })).toBeNull());
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("lists the notes she has left herself and deletes one after asking", async () => {
    await renderOwn();
    confirmMock.mockReturnValue(true);
    const gone = { ...own, written: [] };
    fake.results = [{ ok: true }, gone, gone];
    fireEvent.click(screen.getByRole("button", { name: "Delete: your note to Dora" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["deleteOwnGuestbookNoteFn", { id: 4 }]));
    await waitFor(() => expect(screen.queryByText("Left words")).toBeNull());
  });

  it("removes an approved note and shows a declined one again after all", async () => {
    await renderOwn();
    const removed = { ...own, approved: [], declined: [...own.declined, own.approved[0]!] };
    fake.results = [removed, removed];
    fireEvent.click(screen.getByRole("button", { name: "Remove: the note from Olive" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["decideGuestbookNoteFn", { id: 2, decision: "decline" }]));
    expect(await screen.findByRole("button", { name: "Show it after all: the note from Olive" })).toBeTruthy();
    cleanup();

    await renderOwn();
    const restored = { ...own, declined: [], approved: [...own.approved, own.declined[0]!] };
    fake.results = [restored, restored];
    fireEvent.click(screen.getByRole("button", { name: "Show it after all: the note from Cara" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["decideGuestbookNoteFn", { id: 3, decision: "approve" }]));
    expect(await screen.findByRole("button", { name: "Remove: the note from Cara" })).toBeTruthy();
  });

  it("shows an error alert when changing visibility fails", async () => {
    await renderOwn();
    fake.results = [new Error("We couldn’t change who sees your Guestbook.")];
    chooseValue(screen.getByRole("combobox", { name: /Who sees your Guestbook/i }), "hidden");
    expect((await screen.findByRole("alert")).textContent).toMatch(/couldn’t change who sees/);
  });
});

describe("/account Notifications Monday email", () => {
  it("clicks the Monday-email checkbox on and off, sending each choice", async () => {
    renderWithQueries(<NotificationPrefs />, [[["viewer"], { signedIn: true, member: true, admin: false }]]);
    const box = (await screen.findByRole("checkbox", { name: "Email me on Mondays when I haven’t answered yet" })) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    await waitFor(() => expect(weekly.calls).toEqual([{ on: true }]));
    await waitFor(() => expect((screen.getByRole("checkbox", { name: "Email me on Mondays when I haven’t answered yet" }) as HTMLInputElement).checked).toBe(true));
    fireEvent.click(screen.getByRole("checkbox", { name: "Email me on Mondays when I haven’t answered yet" }));
    await waitFor(() => expect(weekly.calls).toEqual([{ on: true }, { on: false }]));
    await waitFor(() => expect((screen.getByRole("checkbox", { name: "Email me on Mondays when I haven’t answered yet" }) as HTMLInputElement).checked).toBe(false));
  });

  it("shows an alert when the Monday-email choice fails", async () => {
    renderWithQueries(<NotificationPrefs />, [[["viewer"], { signedIn: true, member: true, admin: false }]]);
    const box = await screen.findByRole("checkbox", { name: "Email me on Mondays when I haven’t answered yet" });
    weekly.fail = new Error("We couldn’t save your Monday email setting.");
    fireEvent.click(box);
    expect((await screen.findByRole("alert")).textContent).toMatch(/couldn’t save your Monday email/);
  });
});

describe("/account not-found screen", () => {
  const viewerSeed: [unknown[], unknown] = [["viewer"], { signedIn: true, member: true, admin: false }];

  it("Try again refetches a failed profile read and shows the result", async () => {
    fake.results = [new Error("Something went wrong."), new Error("Something went wrong."), null];
    renderWithQueries(<AccountPage />, [viewerSeed]);
    expect(await screen.findByText("We Couldn’t Load Your Profile")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/Something went wrong/);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Profile Not Found")).toBeTruthy();
    expect(fake.calls.filter(([name]) => name === "ownProfileFn")).toHaveLength(3);
  });

  it("Sign out signs her out and sends her to /auth, and a failure stays as an alert", async () => {
    fake.results = [null];
    renderWithQueries(<AccountPage />, [viewerSeed]);
    expect(await screen.findByText("Profile Not Found")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(auth.signOut).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/auth", replace: true, ignoreBlocker: true }));
    cleanup();

    navigate.mockReset?.();
    navigate.mockClear();
    auth.signOut.mockResolvedValueOnce({ data: null, error: { message: "We couldn’t sign you out. Please try again." } });
    fake.results = [null];
    renderWithQueries(<AccountPage />, [viewerSeed]);
    expect(await screen.findByText("Profile Not Found")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(screen.getAllByRole("alert").some((a) => /couldn’t sign you out/.test(a.textContent ?? ""))).toBe(true));
    expect(navigate).not.toHaveBeenCalled();
  });
});
