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
const guard = vi.hoisted(() => ({ opts: undefined as { disabled?: boolean; enableBeforeUnload?: boolean } | undefined }));
vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs,
  useBlocker: (opts: typeof guard.opts) => { guard.opts = opts; return { status: "idle" }; },
}));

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
const locked = () => new Refusal("Speak, host or pitch an idea comes with Member. Become a Member.", 403, "TIER_LOCKED");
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

  it("asks before an unsent request is lost, closed form or not, and no longer once it is sent or emptied", async () => {
    open();
    const asks = () => [guard.opts?.disabled, guard.opts?.enableBeforeUnload];
    expect(asks()).toEqual([true, false]);
    fireEvent.click(cell(/January/).getByRole("button", { name: /Ask to host/ }));
    const topic = await screen.findByLabelText("What’s it about?");
    expect(asks()).toEqual([true, false]);
    fireEvent.change(topic, { target: { value: "Saying no" } });
    expect(asks()).toEqual([false, true]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(asks()).toEqual([false, true]);
    fireEvent.click(cell(/January/).getByRole("button", { name: /Ask to host/ }));
    fireEvent.change(await screen.findByLabelText("What’s it about?"), { target: { value: " " } });
    expect(asks()).toEqual([true, false]);
    fireEvent.change(screen.getByLabelText("What’s it about?"), { target: { value: "Saying yes" } });
    fake.results = [undefined, [blank("2027-01", { waiting: true, mine })]];
    fireEvent.click(screen.getByRole("button", { name: "Send my request" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(asks()).toEqual([true, false]);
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
    expect(screen.getByText("The Zoom calendar unlocks once you’re welcomed in.")).toBeTruthy();
    // The locked slot is what she sees, so the footer is drawn; main takes no height of its own (member-pages-layout.test.tsx).
    expect(document.querySelector(".air")!.classList.contains("air-unsettled")).toBe(false);
    expect(screen.getByRole("main").className).not.toMatch(/\bmin-h-/);
    expect(fake.calls).toEqual([]);
    cleanup();
    fake.results = [locked(), []];
    open({ months: null });
    expect((await screen.findByRole("link", { name: "Become a Member." })).getAttribute("href")).toBe("/membership");
    expect(screen.queryByRole("heading", { name: "Your Zooms" })).toBeNull();
  });

  it("says why, and puts her there, when her plan changed while she was asking", async () => {
    open();
    fireEvent.click(cell(/January/).getByRole("button", { name: /Ask to host/ }));
    fireEvent.change(await screen.findByLabelText("What’s it about?"), { target: { value: "Saying no" } });
    fake.results = [locked(), locked(), []];
    fireEvent.click(screen.getByRole("button", { name: "Send my request" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement?.textContent).toMatch(/^Speak, host or pitch an idea comes with Member/));
  });

  it("lets a confirmed host whose plan no longer has the calendar step down, without showing her the calendar", async () => {
    fake.results = [locked(), [{ month: "2027-03", ...mine, date: "2027-03-11", status: "confirmed" }]];
    open({ months: null });
    const hers = within(await screen.findByRole("region", { name: "Your Zooms" }));
    expect(hers.getByText("Pricing your work", { exact: false }).textContent).toBe("You’re hosting: Pricing your work");
    expect(hers.getByText("Thursday, March 11, 6:30 PM New York time")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Ask to host/ })).toBeNull();
    fake.results = [undefined, locked(), []];
    fireEvent.click(hers.getByRole("button", { name: "I can’t host after all for March 2027" }));
    expect(await screen.findByText("Your request for March 2027 is withdrawn.")).toBeTruthy();
    expect(fake.calls[2]).toEqual(["withdrawZoomFn", { id: "z1" }]);
    expect(confirm.mock.calls[0]![0]).toMatch(/^Step down from hosting in March 2027\?/);
    expect(hers.queryByRole("button")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Your Zooms" })));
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
    expect(ana.getByRole("link", { name: "ana@x.test" }).getAttribute("href")).toBe("mailto:ana@x.test");
    expect(ana.getByText("· Business", { exact: false })).toBeTruthy();
    expect(ana.getByText(/Another request stands for March 2027/)).toBeTruthy();
    fireEvent.change(ana.getByLabelText("Day (optional)"), { target: { value: "2027-03-18" } });
    fake.results = [undefined, [request({ status: "confirmed", date: "2027-03-18", time: "18:30" })]];
    const press = ana.getByRole("button", { name: "Confirm Ana Lima’s March 2027 Zoom" });
    press.focus();
    fireEvent.click(press);
    await waitFor(() => expect(fake.calls[0]).toEqual(["decideZoomHostFn", { id: "z1", was: "requested", status: "confirmed", date: "2027-03-18", time: "18:30" }]));
    expect(confirm.mock.calls[0]![0]).toMatch(/Confirm Ana Lima to host in March 2027\? The day is Thursday, March 18, 6:30 PM/);
    expect(await screen.findByRole("region", { name: "Confirmed" })).toBeTruthy();
    // She is taken along to the request, now in the other list.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Ana Lima, March 2027" })));
  });

  it("fills in no day that has gone by since she asked", () => {
    panel([request({ preferredDate: "2020-03-11" })]);
    expect((screen.getByLabelText("Day (optional)") as HTMLInputElement).value).toBe("");
    expect(screen.getByText(/^She’d like Wednesday, March 11/)).toBeTruthy();
  });

  it("declines, and does nothing when she thinks again", async () => {
    panel([request()]);
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: /^Decline/ }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(fake.calls).toEqual([]);
    fake.results = [undefined, []];
    fireEvent.click(screen.getByRole("button", { name: /^Decline/ }));
    await waitFor(() => expect(fake.calls[0]).toEqual(["decideZoomHostFn", { id: "z1", was: "requested", status: "declined" }]));
    expect(await screen.findByText(/No one has asked to host a Zoom yet/)).toBeTruthy();
  });

  it("clears the time with the day, once she leaves the field, and keeps it while she is still typing", async () => {
    panel([request({ status: "confirmed", date: "2027-03-11", time: "18:30" })]);
    const day = screen.getByLabelText("Day (optional)"), time = screen.getByLabelText("New York time (optional)") as HTMLInputElement;
    fireEvent.focus(day);
    fireEvent.change(day, { target: { value: "" } }); // a day half typed reads as none too
    expect(time.value).toBe("18:30");
    fireEvent.change(day, { target: { value: "2027-03-18" } });
    fireEvent.blur(day);
    expect(time.value).toBe("18:30");
    fireEvent.focus(day);
    fireEvent.change(day, { target: { value: "" } });
    fireEvent.blur(day);
    expect(time.value).toBe("");
    fake.results = [undefined, [request({ status: "confirmed" })]];
    fireEvent.click(screen.getByRole("button", { name: /^Save the day/ }));
    await waitFor(() => expect(fake.calls[0]).toEqual(["decideZoomHostFn", { id: "z1", was: "confirmed", status: "confirmed", date: "", time: "", wasDate: "2027-03-11", wasTime: "18:30" }]));
  });

  it("sends what she was looking at, and keeps the refusal on screen when the row moves or goes", async () => {
    panel([request({ status: "confirmed", date: "2027-03-11" })]);
    const save = () => {
      fireEvent.change(screen.getByLabelText("Day (optional)"), { target: { value: "2027-03-18" } });
      fireEvent.click(screen.getByRole("button", { name: /^Save the day/ }));
    };
    fake.results = [new Refusal("This request is now declined.", 409, "CONFLICT"), [request({ status: "declined" })]];
    save();
    const past = within(await screen.findByRole("region", { name: "Past and declined" }));
    expect(fake.calls[0]).toMatchObject(["decideZoomHostFn", { was: "confirmed", status: "confirmed", date: "2027-03-18" }]);
    expect(past.getByRole("alert").textContent).toBe("This request is now declined.");
    // Confirming it now is her own choice, made on what it says.
    fake.results = [new Refusal("She has withdrawn this request.", 409, "CONFLICT"), []];
    fireEvent.click(past.getByRole("button", { name: /^Confirm/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("She has withdrawn this request."));
    expect(fake.calls[2]).toMatchObject(["decideZoomHostFn", { was: "declined", status: "confirmed" }]);
    expect(screen.queryByRole("article")).toBeNull();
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
  // UX audit LCK-01: the locked line carries the next step only for an account with no application.
  it.each([[false, true], [true, false]] as const)("before approval, hasApplication %s: /join shown %s", (hasApplication, link) => {
    renderWithQueries(<Page />, [
      [["viewer"], { signedIn: true, member: false, admin: false, declined: false }],
      [["profile", "u1"], { profile: { full_name: "Rosa", status: "pending", catalogue_number: null }, avatarUrl: undefined, hasApplication }],
    ]);
    expect(screen.getByText("The Zoom calendar unlocks once you’re welcomed in.")).toBeTruthy();
    expect(!!screen.queryByRole("link", { name: /start your application/i })).toBe(link);
  });
});
