// @vitest-environment jsdom
// /zoom as a member uses it, and /admin/zoom as an admin does: what each month says, asking, withdrawing, answering.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { installDomStubs, renderWithQueries } from "@/test/dom";

const confirm = vi.hoisted(() => vi.fn(async (_message: string, _label?: string, _danger?: boolean) => true));
vi.mock("@/app/layout/confirm", async (orig) => ({ ...(await orig<object>()), askConfirm: confirm }));
vi.mock("@/features/zoom/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { fake } from "@/test/fake-fns";
import { Refusal } from "@/app/refusal";
import { Route } from "@/routes/_authenticated/zoom";
import { ZoomHostsPanel } from "./AdminZooms";
import type { AdminZoomHost, ZoomMonth } from "./zoom";

installDomStubs();
vi.spyOn(Route, "useRouteContext").mockReturnValue({ user: { id: "u1", name: "Rosa", email: "u1@x.test" } } as never);
const Page = Route.options.component as React.ComponentType;
afterEach(() => { cleanup(); fake.reset(); confirm.mockClear(); });

const blank = (month: string, over: Partial<ZoomMonth> = {}): ZoomMonth => ({ month, open: true, waiting: false, hosts: [], mine: null, ...over });
const mine = { id: "z1", topic: "Pricing your work", note: "", date: "2027-02-11", time: "18:30", status: "requested" as const };
const months: ZoomMonth[] = [
  blank("2027-01"),
  blank("2027-02", { waiting: true, mine }),
  blank("2027-03", { waiting: true }),
  blank("2027-04", { hosts: [{ id: "z2", name: "Bea Ruiz", topic: "Hiring", date: null, time: null, mine: false }] }),
];
const member = { signedIn: true, member: true, admin: false };
const open = (over: { viewer?: unknown; months?: unknown } = {}) => renderWithQueries(<Page />, [
  [["viewer"], over.viewer ?? member],
  [["profile", "u1"], { profile: { full_name: "Rosa", status: "approved", catalogue_number: 1 }, avatarUrl: undefined }],
  ...(over.months === null ? [] : [[["zoom", "calendar", "u1"], over.months ?? months] as [unknown[], unknown]]),
]);
const cell = (name: RegExp) => within(screen.getByRole("heading", { level: 3, name }).closest("li")!);

describe("/zoom", () => {
  it("stays out of search and sits under the Calendar link, beside the events", () => {
    const meta = (Route.options.head as () => { meta: Record<string, string>[] })().meta;
    expect(meta).toContainEqual({ name: "robots", content: "noindex" });
    open();
    expect(within(screen.getByRole("navigation", { name: "Members" })).getByRole("link", { name: "Calendar" }).getAttribute("aria-current")).toBe("page");
    expect(within(screen.getByRole("navigation", { name: "Calendars" })).getAllByRole("link").map((l) => [l.textContent, l.getAttribute("href"), l.getAttribute("aria-current")]))
      .toEqual([["Events", "/calendar", null], ["Zooms", "/zoom", "page"]]);
  });

  it("says of each month whether it is open, waiting or confirmed, and offers to host", () => {
    open();
    expect(cell(/January/).getByText("Open")).toBeTruthy();
    expect(cell(/January/).getByRole("button", { name: "Ask to host in January 2027" })).toBeTruthy();
    expect(cell(/February/).getByText("Waiting on the club")).toBeTruthy();
    expect(cell(/February/).getByText(/Thursday, February 11, 6:30 PM New York time/)).toBeTruthy();
    expect(cell(/February/).queryByRole("button", { name: /Ask/ })).toBeNull();
    expect(cell(/March/).getByText(/Someone has asked to host/)).toBeTruthy();
    expect(cell(/April/).getByText("Confirmed")).toBeTruthy();
    expect(cell(/April/).getByText("Bea Ruiz")).toBeTruthy();
    expect(cell(/April/).getByText("Day to be set")).toBeTruthy();
    expect(cell(/April/).getByRole("button", { name: "Ask to host another in April 2027" })).toBeTruthy();
  });

  it("sends what she typed, says so, and puts her at the month", async () => {
    open();
    fireEvent.click(cell(/January/).getByRole("button", { name: /Ask to host/ }));
    const dialog = within(await screen.findByRole("dialog", { name: "Host a Zoom in January 2027" }));
    fireEvent.change(dialog.getByLabelText("What’s it about?"), { target: { value: "Saying no" } });
    const day = dialog.getByLabelText("A day you’d like (optional)") as HTMLInputElement;
    expect([day.min, day.max]).toEqual(["2027-01-01", "2027-01-31"]);
    fireEvent.change(day, { target: { value: "2027-01-12" } });
    fireEvent.change(dialog.getByLabelText("A note to the club (optional)"), { target: { value: "With slides" } });
    fake.results = [undefined, [blank("2027-01", { waiting: true, mine: { ...mine, topic: "Saying no" } })]];
    fireEvent.click(dialog.getByRole("button", { name: "Send my request" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(fake.calls[0]).toEqual(["askToHostFn", { month: "2027-01", topic: "Saying no", date: "2027-01-12", time: "", note: "With slides" }]);
    expect(await screen.findByText(/Your request for January 2027 is waiting on the club/)).toBeTruthy();
    expect(cell(/January/).getByText("Saying no", { exact: false })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 3, name: /January/ })));
  });

  it("keeps the form and her words when the server refuses, and when she closes it", async () => {
    open();
    const start = () => fireEvent.click(cell(/January/).getByRole("button", { name: /Ask to host/ }));
    start();
    fireEvent.change(await screen.findByLabelText("What’s it about?"), { target: { value: "Saying no" } });
    fake.results = [new Refusal("You can send 5 requests a day. Please try again tomorrow.", 409, "RATE_LIMITED"), months];
    fireEvent.click(screen.getByRole("button", { name: "Send my request" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/5 requests a day/);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    start();
    expect((await screen.findByLabelText("What’s it about?") as HTMLInputElement).value).toBe("Saying no");
  });

  it("withdraws her own request once she says so", async () => {
    open();
    fake.results = [undefined, [blank("2027-02")]];
    fireEvent.click(cell(/February/).getByRole("button", { name: "Withdraw my request for February 2027" }));
    await waitFor(() => expect(fake.calls[0]).toEqual(["withdrawZoomFn", { id: "z1" }]));
    expect(confirm.mock.calls[0]![0]).toMatch(/^Withdraw your request for February 2027\?/);
    expect(await screen.findByText("Your request for February 2027 is withdrawn.")).toBeTruthy();
    expect(cell(/February/).getByText("Open")).toBeTruthy();
  });

  it("tells a pending member and a guest why instead, and asks nothing for the first", async () => {
    open({ viewer: { signedIn: true, member: false, admin: false }, months: null });
    expect(screen.getByText(/unlocks once you’re welcomed in/)).toBeTruthy();
    expect(fake.calls).toEqual([]);
    cleanup();
    fake.results = [new Refusal("Speak, host or pitch an idea comes with Member. Become a Member.", 403, "TIER_LOCKED")];
    open({ months: null });
    expect((await screen.findByRole("link", { name: "Become a Member." })).getAttribute("href")).toBe("/membership");
  });
});

describe("/admin/zoom", () => {
  const request = (over: Partial<AdminZoomHost> = {}): AdminZoomHost => ({
    id: "z1", userId: "u2", name: "Ana Lima", email: "ana@x.test", tier: "business", active: true, month: "2027-03", past: false,
    topic: "Pricing your work", note: "I have slides", preferredDate: "2027-03-11", preferredTime: "18:30", date: null, time: null,
    status: "requested", createdAt: 0, ...over,
  });
  const panel = (list: AdminZoomHost[]) => renderWithQueries(<ZoomHostsPanel />, [[["zoom", "admin"], list]]);

  it("confirms with the day she asked for unless the admin changes it, and links to the new-event page", async () => {
    panel([request(), request({ id: "z3", name: "Bea Ruiz" })]);
    expect(screen.getByRole("link", { name: "Add the event in Events" }).getAttribute("href")).toBe("/admin/events/new");
    const ana = within(screen.getByRole("article", { name: "Ana Lima, March 2027" }));
    expect(ana.getByText("She’d like Thursday, March 11, 6:30 PM New York time")).toBeTruthy();
    expect(ana.getByText("ana@x.test · Business")).toBeTruthy();
    expect(ana.getByText(/Another request stands for March 2027/)).toBeTruthy();
    fireEvent.change(ana.getByLabelText("Day (optional)"), { target: { value: "2027-03-18" } });
    fake.results = [undefined, [request({ status: "confirmed", date: "2027-03-18", time: "18:30" })]];
    fireEvent.click(ana.getByRole("button", { name: "Confirm Ana Lima’s March 2027 Zoom" }));
    await waitFor(() => expect(fake.calls[0]).toEqual(["decideZoomHostFn", { id: "z1", status: "confirmed", date: "2027-03-18", time: "18:30" }]));
    expect(confirm.mock.calls[0]![0]).toMatch(/Confirm Ana Lima to host in March 2027\? The day is Thursday, March 18, 6:30 PM/);
    expect(await screen.findByRole("region", { name: "Confirmed" })).toBeTruthy();
  });

  it("declines, and does nothing when she thinks again", async () => {
    panel([request()]);
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: /^Decline/ }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(fake.calls).toEqual([]);
    fake.results = [undefined, []];
    fireEvent.click(screen.getByRole("button", { name: /^Decline/ }));
    await waitFor(() => expect(fake.calls[0]).toEqual(["decideZoomHostFn", { id: "z1", status: "declined" }]));
    expect(await screen.findByText(/No one has asked to host a Zoom yet/)).toBeTruthy();
  });

  it("offers Save the day on a confirmed one only once it moves, and only Decline where confirming can't be", () => {
    panel([request({ status: "confirmed", date: "2027-03-11", time: null }), request({ id: "z4", name: "Cora", past: true, month: "2026-11", preferredDate: null, preferredTime: null })]);
    const ana = within(screen.getByRole("article", { name: "Ana Lima, March 2027" }));
    expect(ana.queryByRole("button", { name: /Save/ })).toBeNull();
    fireEvent.change(ana.getByLabelText("New York time (optional)"), { target: { value: "19:00" } });
    expect(ana.getByRole("button", { name: /Save the day/ })).toBeTruthy();
    const cora = within(screen.getByRole("article", { name: "Cora, November 2026" }));
    expect(cora.getAllByRole("button").map((b) => b.textContent)).toEqual(["Decline"]);
  });
});
