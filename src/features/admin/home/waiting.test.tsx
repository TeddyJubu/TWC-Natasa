// @vitest-environment jsdom
// Home's "Waiting on you": one list of five kinds, the open item with its section's own decisions, and what happens right
// after one. The fake server holds the lists, so a decided item leaves the way it does live: by being read again.
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Refusal } from "@/app/refusal";
import { renderWithQueries } from "@/test/dom";
import type { AdminZoomHost } from "@/features/zoom/zoom";
import type { AdminReview } from "@/features/member-links/queries";
import type { AdminApplication, AdminBooking, InboxMessage } from "../queries";

type Lists = { applications: AdminApplication[]; inbox: InboxMessage[]; reviews: AdminReview[]; bookings: AdminBooking[]; zoom: AdminZoomHost[] };
const server = vi.hoisted(() => ({ lists: {} as Record<string, { id: string; status?: string }[]>, down: new Set<string>(), sent: [] as unknown[][], refuse: null as string | null, decided: null as string | null, welcome: { queued: true } as object }));
const { confirm } = vi.hoisted(() => ({ confirm: vi.fn((_message: string) => true) }));
const api = vi.hoisted(() => ({
  read: (list: string) => async () => {
    const answer = structuredClone(server.lists[list]);
    const down = server.down.has(list);
    await (await import("@/test/fake-fns")).serverAnswer();
    if (down) throw new Error("offline");
    return answer;
  },
  /** A decision on one row of `list`, which gets `status` ("gone" leaves the list). */
  write: (name: string, list: string, status?: string, answer?: () => unknown) => async ({ data }: { data: { id: string; status?: string } }) => {
    server.sent.push([name, data]);
    await (await import("@/test/fake-fns")).serverAnswer();
    if (server.decided) { server.lists[list] = server.lists[list]!.filter((r) => r.id !== data.id); throw new Refusal(server.decided, 409, "DECIDED_MEANWHILE"); }
    if (server.refuse) throw new Error(server.refuse);
    const to = status ?? data.status;
    server.lists[list] = server.lists[list]!.flatMap((r) => (r.id !== data.id ? [r] : to === "gone" ? [] : [{ ...r, status: to }]));
    return answer?.();
  },
}));
vi.mock("../fns", async (orig) => ({
  ...(await orig<object>()),
  adminApplicationsFn: api.read("applications"), adminInboxFn: api.read("inbox"), adminBookingsFn: api.read("bookings"),
  approveAndWelcomeFn: api.write("approve", "applications", "approved", () => ({ applicationId: "x", welcome: server.welcome })),
  declineAndEmailFn: api.write("decline and email", "applications", "declined", () => ({ queued: true })),
  reviewApplicationFn: api.write("review", "applications"),
  closeAsDuplicateFn: api.write("close", "applications", "gone"),
  archiveMessageFn: api.write("archive", "inbox", "archived"),
  setBookingStatusFn: api.write("booking", "bookings"),
  adminMembersFn: async () => MEMBERS, adminNotesFn: async () => [], adminHomeFn: async () => null,
  adminCountsFn: async () => ({ inbox: 0, applications: 0, reviews: 0, bookings: 0, zoom: 0 }),
}));
vi.mock("@/features/member-links/fns", async (orig) => ({ ...(await orig<object>()), adminReviewsFn: api.read("reviews"), markReviewDoneFn: api.write("handled", "reviews", "gone") }));
vi.mock("@/features/zoom/fns", async (orig) => ({ ...(await orig<object>()), adminZoomHostsFn: api.read("zoom"), decideZoomHostFn: api.write("zoom", "zoom") }));
vi.mock("@/app/layout/confirm", async (orig) => ({ ...(await orig<object>()), askConfirm: (message: string) => Promise.resolve(confirm(message)) }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Waiting } from "./Waiting";
import { nextOpen, waited } from "./waiting-items";

const MEMBERS = [{ id: "m1", full_name: "Rosa Lind", email: "rosa@x.test", neighborhood: "Sunnyside", avatar_path: null }];
const application = (id: string, full_name: string, created_at: string, over: Partial<AdminApplication> = {}) => ({
  id, full_name, email: `${id}@x.test`, user_id: null, neighborhood: "Astoria", status: "pending", created_at, reviewed_at: null, reviewed_by: null,
  closed_as: null, closed_at: null, closed_by: null, duplicate: null, card: null, photo_path: null, awaits_account: false,
  answers: { business_practice: "A small bakery" }, ...over,
}) as AdminApplication;
const message = (id: string, name: string, created_at: string, over: Partial<InboxMessage> = {}) => ({
  id, kind: "contact", name, email: `${id}@x.test`, topic: "Press", business: null, collaboration_type: null, constellation: null, event_type: null, place: null,
  guests: null, message: "Could we talk about a story?", status: "new", created_at, replied_at: null, replied_by: null, ...over,
}) as InboxMessage;
/** One of each kind, oldest first: Theo (application), Ana (message), Ines (review), Rosa (headshot), Lu (Zoom). */
const oneOfEach = (): Lists => ({
  applications: [application("a1", "Theo Brandt", "2026-11-01T15:00:00Z", { duplicate: "applications" })],
  inbox: [message("i1", "Ana Ruiz", "2026-11-02T15:00:00Z")],
  reviews: [{ id: "r1", member_id: "m9", full_name: "Ines Moreau", answers: { business_practice: "Moreau Studio", email: "ines@x.test" }, created_at: "2026-11-03T15:00:00Z" }],
  bookings: [{ id: "b1", user_id: "m1", preferred_date: "2026-12-18", preferred_time: "Morning", notes: "Natural light, please.", status: "requested", created_at: "2026-11-04T15:00:00Z", payment_id: "t1", included_year: null, payment_status: "seated", payment_cents: 7500, payment_refunded_cents: 0 }],
  zoom: [{ id: "z1", userId: "m8", name: "Lu Chen", email: "lu@x.test", tier: "member", active: true, month: "2027-01", past: false, topic: "Pricing handmade work", note: "I have a spreadsheet.", preferredDate: "2027-01-14", preferredTime: "18:30", date: null, time: null, status: "requested", createdAt: Date.parse("2026-11-05T15:00:00Z") }],
});
const none = (): Lists => ({ applications: [], inbox: [], reviews: [], bookings: [], zoom: [] });

const part = () => screen.getByRole("region", { name: "Waiting on you" });
const list = () => within(part()).getByRole("list", { name: /^Waiting on you/ });
const lines = () => within(list()).getAllByRole("button");
const line = (name: string) => within(list()).getByRole("button", { name: new RegExp(`${name}`) });
const item = (name: string) => screen.findByRole("article", { name });
/** Half a second and more after an item opened by itself, when its one-press decisions are taken again. */
const clock = { now: performance.now.bind(performance), ahead: 0 };
const settled = async (name: string) => { await item(name); clock.ahead += 600; };
const press = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const sentence = () => part().querySelector(".ah-block__note [role=status], [role=status]")!.textContent;
/** Another admin, another tab: the lists are this now, and Home reads them again. */
async function elsewhere(view: ReturnType<typeof renderWithQueries>, lists: Partial<Lists>) {
  server.lists = { ...none(), ...lists };
  await act(() => view.queryClient.invalidateQueries());
}
async function show(lists: Partial<Lists> = oneOfEach()) {
  server.lists = { ...none(), ...lists };
  const view = renderWithQueries(<Waiting />);
  await waitFor(() => expect(screen.queryByText("Checking what’s waiting…")).toBeNull());
  await waitFor(() => expect(document.querySelector(".ahw-table--wait")).toBeNull());
  return view;
}

beforeEach(() => {
  server.down.clear();
  Object.assign(server, { sent: [], refuse: null, decided: null, welcome: { queued: true } });
  confirm.mockReset();
  confirm.mockReturnValue(true);
  clock.ahead = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock.now() + clock.ahead);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.mocked(performance.now).mockRestore(); });

describe("the list", () => {
  it("holds every kind, longest waiting first, each line saying who, what and about what; only what waits is in it", async () => {
    const lists = oneOfEach();
    await show({ ...lists, applications: [...lists.applications, application("a2", "Pia Baker", "2026-10-01T15:00:00Z", { status: "approved" }), application("a3", "Jo Finn", "2026-10-01T15:00:00Z", { closed_as: "duplicate" })] });
    expect(lines().map((l) => l.querySelector(".ahw-row__name")!.textContent)).toEqual(["Theo Brandt", "Ana Ruiz", "Ines Moreau", "Rosa Lind", "Lu Chen"]);
    expect(line("Theo Brandt").textContent).toMatch(/Application.*Possible duplicate.*A small bakery/);
    expect(line("Ana Ruiz").textContent).toMatch(/Contact message.*Press · Could we talk/);
    expect(line("Ines Moreau").textContent).toMatch(/Member review.*Moreau Studio/);
    expect(line("Rosa Lind").textContent).toMatch(/Headshot.*Morning/);
    expect(line("Lu Chen").textContent).toMatch(/Zoom host.*Pricing handmade work · January 2027/);
    expect(sentence()).toBe("1 message, 1 application, 1 member review, 1 headshot request and 1 Zoom host request are waiting on you.");
  });

  it("filters by kind, each with its count, and goes back to all when a kind's last one is decided", async () => {
    await show();
    const pills = within(part()).getByRole("group", { name: "Show" });
    expect([...pills.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["All5", "Applications1", "Messages1", "Member reviews1", "Headshots1", "Zoom hosts1"]);
    fireEvent.click(within(pills).getByRole("button", { name: /Messages/ }));
    expect(lines()).toHaveLength(1);
    expect(await item("Ana Ruiz")).toBeTruthy();
    press(/^Archive the message from Ana Ruiz/);
    await waitFor(() => expect(lines()).toHaveLength(4));
    expect(within(pills).queryByRole("button", { name: /Messages/ })).toBeNull();
  });

  it("is one Tab stop: the arrows, Home and End walk it, and a line opens its item with the focus on its heading", async () => {
    await show();
    expect(lines().filter((l) => l.tabIndex === 0)).toEqual([line("Theo Brandt")]);
    line("Theo Brandt").focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(line("Ana Ruiz"));
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(line("Lu Chen"));
    expect(lines().filter((l) => l.tabIndex === 0)).toEqual([line("Lu Chen")]);
    fireEvent.click(line("Lu Chen"));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 3, name: "Lu Chen" })));
    expect(line("Lu Chen").getAttribute("aria-current")).toBe("true");
  });
});

describe("the open item", () => {
  it("an application names her plan once, beside her email, not again among her answers", async () => {
    await show({ ...none(), applications: [application("a1", "Theo Brandt", "2026-11-01T15:00:00Z", { answers: { plan: "business", business_practice: "A small bakery" } as never })] });
    const open = within(await item("Theo Brandt"));
    expect(open.getAllByText(/^business$/i)).toHaveLength(1);
    expect(open.getAllByText("Plan")).toHaveLength(1);
  });

  it("an application: her answers, the duplicate warning, and its row on the section's page", async () => {
    await show();
    const open = within(await item("Theo Brandt"));
    expect(open.getByText("A small bakery")).toBeTruthy();
    expect(open.getByText(/Check before approving\.$/)).toBeTruthy();
    expect(open.getByRole("link", { name: "a1@x.test" }).getAttribute("href")).toBe("mailto:a1@x.test");
    expect(open.getByRole("link", { name: /^Open in Applications/ }).getAttribute("href")).toBe("/admin/applications?q=Theo+Brandt#application-a1"); // twenty a page there: her name brings her row onto it
  });

  it("a message in full, a review's answers, a headshot's day and payment, and a Zoom host's wish with the fields its confirm needs", async () => {
    await show();
    fireEvent.click(line("Ana Ruiz"));
    expect(within(await item("Ana Ruiz")).getByText("Could we talk about a story?")).toBeTruthy();
    fireEvent.click(line("Ines Moreau"));
    expect(within(await item("Ines Moreau")).getByText("Moreau Studio")).toBeTruthy();
    fireEvent.click(line("Rosa Lind"));
    const headshot = within(await item("Rosa Lind"));
    for (const text of ["Morning", "Natural light, please.", "$75 · Paid", /Declining doesn’t refund her/]) expect(headshot.getByText(text)).toBeTruthy();
    fireEvent.click(line("Lu Chen"));
    const zoom = within(await item("Lu Chen"));
    expect(zoom.getByText("I have a spreadsheet.")).toBeTruthy();
    expect(zoom.getByLabelText<HTMLInputElement>(/^Day/).value).toBe("2027-01-14");
    expect(zoom.getByLabelText<HTMLInputElement>(/^New York time/).value).toBe("18:30");
  });

  it("a review sent without an answer says so", async () => {
    await show({ reviews: [{ ...oneOfEach().reviews[0]!, answers: {} }] });
    expect(within(await item("Ines Moreau")).getByText("She sent it without an answer.")).toBeTruthy();
  });
});

describe("a decision", () => {
  it("asks in the section's words, then the item leaves, the next opens with the focus on its heading, and the outcome is announced", async () => {
    await show();
    await item("Theo Brandt");
    screen.getByRole("button", { name: "Approve Theo Brandt" }).focus();
    press(/^Approve Theo Brandt/);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 3, name: "Ana Ruiz" })));
    expect(confirm.mock.calls).toEqual([["Approve Theo Brandt? We’ll email the welcome to a1@x.test."]]);
    expect(server.sent).toEqual([["approve", { kind: "application", id: "a1", was: "pending" }]]);
    const said = await screen.findByText("Approved Theo Brandt. The welcome email is on its way; whether it went shows on the row.");
    expect(said.getAttribute("role")).toBe("status");
    expect(lines()).toHaveLength(4);
  });

  it("sends nothing when the question is answered no", async () => {
    confirm.mockReturnValue(false);
    await show();
    await item("Theo Brandt");
    press(/^Approve Theo Brandt/);
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(server.sent).toEqual([]);
    expect(lines()).toHaveLength(5);
  });

  it("works down the whole list, each kind by its own action, and ends with the focus on the last outcome", async () => {
    await show();
    await item("Theo Brandt");
    press(/^Decline Theo Brandt/);
    fireEvent.click(await screen.findByRole("button", { name: "Decline without email" }));
    await settled("Ana Ruiz");
    press(/^Archive the message from Ana Ruiz/);
    await settled("Ines Moreau");
    press(/^Mark the review from Ines Moreau as handled/);
    await item("Rosa Lind");
    press(/^Confirm Rosa Lind’s session/);
    await item("Lu Chen");
    expect(await screen.findByText("Confirmed Rosa Lind’s session.")).toBeTruthy();
    press(/^Confirm Lu Chen’s January 2027 Zoom/);
    const last = "Confirmed Lu Chen to host in January 2027.";
    await screen.findByText(last);
    expect(confirm.mock.calls.at(-1)![0]).toMatch(/^Confirm Lu Chen to host in January 2027\? The day is .* Members see her name and topic, and we email her\.$/);
    expect(server.sent).toEqual([
      ["review", { id: "a1", status: "declined", was: "pending" }], ["archive", { id: "i1" }], ["handled", { id: "r1" }], ["booking", { id: "b1", status: "confirmed", was: "requested", date: "2026-12-18", time: "Morning" }],
      ["zoom", { id: "z1", was: "requested", status: "confirmed", date: "2027-01-14", time: "18:30" }],
    ]);
    expect(sentence()).toBe("Nothing is waiting on you.");
    expect(screen.getByText(/^All done\./)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText(last)));
  });

  it("keeps an email that did not go until it is dismissed, whatever is decided after it", async () => {
    server.welcome = { queued: false, reason: "no-application" };
    await show();
    await item("Theo Brandt");
    press(/^Approve Theo Brandt/);
    const unsent = /^Approved Theo Brandt\. There is no application on file/;
    expect((await screen.findByText(unsent)).getAttribute("role")).toBe("alert");
    await settled("Ana Ruiz");
    press(/^Archive the message from Ana Ruiz/);
    expect(await screen.findByText("Archived the message from Ana Ruiz.")).toBeTruthy();
    await settled("Ines Moreau");
    press(/^Mark the review from Ines Moreau as handled/);
    expect(await screen.findByText("Marked the review from Ines Moreau as handled.")).toBeTruthy();
    // One good outcome takes the last one's place; the unsent email stays under it.
    expect(screen.queryByText("Archived the message from Ana Ruiz.")).toBeNull();
    const row = screen.getByText(unsent).closest("div")!;
    fireEvent.click(within(row).getByRole("button", { name: "Dismiss this message" }));
    expect(screen.queryByText(unsent)).toBeNull();
    expect(screen.getByText("Marked the review from Ines Moreau as handled.")).toBeTruthy();
  });

  it("a refusal says why and leaves the item open; a second try takes its place", async () => {
    server.refuse = "Someone else answered this one.";
    await show({ inbox: oneOfEach().inbox });
    await item("Ana Ruiz");
    press(/^Archive the message/);
    expect((await screen.findByText("Ana Ruiz: Someone else answered this one.")).getAttribute("role")).toBe("alert");
    expect(await item("Ana Ruiz")).toBeTruthy();
    server.refuse = null;
    press(/^Archive the message/);
    expect(await screen.findByText("Archived the message from Ana Ruiz.")).toBeTruthy();
    expect(screen.queryByText(/Someone else answered/)).toBeNull();
  });
});

describe("the next person", () => {
  const two = () => ({ inbox: [...oneOfEach().inbox, message("i2", "Bea Holt", "2026-11-06T15:00:00Z")] });

  it("takes no second half of a double press on Archive, which was meant for the one before", async () => {
    await show(two());
    await item("Ana Ruiz");
    press(/^Archive the message from Ana Ruiz/);
    await item("Bea Holt");
    press(/^Archive the message from Bea Holt/);
    expect(server.sent).toEqual([["archive", { id: "i1" }]]);
    await settled("Bea Holt");
    press(/^Archive the message from Bea Holt/);
    await waitFor(() => expect(server.sent).toHaveLength(2));
  });

  it("waits while the open one was answered elsewhere: it stays, says so and has nothing to press but the way on", async () => {
    const view = await show(two());
    const archive = within(await item("Ana Ruiz")).getByRole("button", { name: /^Archive/ });
    archive.focus();
    await elsewhere(view, { inbox: two().inbox.slice(1) });
    const open = within(await item("Ana Ruiz"));
    expect(open.getByRole("alert").textContent).toBe("This has already been handled, so there is nothing left to decide.");
    expect(open.queryByRole("button", { name: /^Archive/ })).toBeNull();
    expect(open.getByText("Could we talk about a story?")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 3, name: "Ana Ruiz" }));
    expect(lines()).toHaveLength(1);
    fireEvent.click(open.getByRole("button", { name: "Open the next one" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 3, name: "Bea Holt" })));
    expect(server.sent).toEqual([]);
  });

  it("stays put when someone else’s item is answered elsewhere, and opens from its line or by the filter as ever", async () => {
    const view = await show();
    fireEvent.click(line("Ines Moreau"));
    await item("Ines Moreau");
    await elsewhere(view, { ...oneOfEach(), applications: [] });
    await waitFor(() => expect(lines()).toHaveLength(4));
    expect(await item("Ines Moreau")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    await elsewhere(view, { ...oneOfEach(), applications: [], reviews: [] });
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(within(part()).getByRole("button", { name: /^Headshots/ }));
    expect(await item("Rosa Lind")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("waits too when her own decision comes second: it says who was first, and nobody is decided on in her place", async () => {
    server.decided = "Maya Chen has already declined this application, so this decision wasn’t saved.";
    await show();
    await item("Theo Brandt");
    press(/^Approve Theo Brandt/);
    expect((await screen.findByText(`Theo Brandt: ${server.decided}`)).getAttribute("role")).toBe("alert");
    const open = within(await item("Theo Brandt"));
    expect(await open.findByText("This has already been handled, so there is nothing left to decide.")).toBeTruthy();
    expect(open.queryByRole("button", { name: /^Approve/ })).toBeNull();
    expect(lines()).toHaveLength(4);
    fireEvent.click(open.getByRole("button", { name: "Open the next one" }));
    expect(await item("Ana Ruiz")).toBeTruthy();
  });

  it("is nobody when the last one is answered elsewhere", async () => {
    const view = await show({ inbox: oneOfEach().inbox });
    await item("Ana Ruiz");
    await elsewhere(view, {});
    expect(await screen.findByText(/^All done\./)).toBeTruthy();
    expect(screen.queryByRole("article")).toBeNull();
  });
});

it("a Zoom host’s day, once changed, is kept while another line is open", async () => {
  await show();
  fireEvent.click(line("Lu Chen"));
  fireEvent.change(within(await item("Lu Chen")).getByLabelText(/^New York time/), { target: { value: "19:15" } });
  fireEvent.click(line("Ana Ruiz"));
  await item("Ana Ruiz");
  fireEvent.click(line("Lu Chen"));
  expect(within(await item("Lu Chen")).getByLabelText<HTMLInputElement>(/^New York time/).value).toBe("19:15");
});

describe("a list that failed", () => {
  it("is named with Try again, the others still usable, and is never nothing waiting", async () => {
    server.down.add("reviews");
    await show({ ...none(), inbox: oneOfEach().inbox, reviews: oneOfEach().reviews });
    expect(await screen.findByText("We couldn’t load member reviews right now.")).toBeTruthy();
    expect(lines()).toHaveLength(1);
    press(/^Archive the message/);
    await waitFor(() => expect(sentence()).toBe("Some of this couldn’t load, so there may be more waiting."));
    expect(screen.queryByText(/^All done\./)).toBeNull();
    server.down.clear();
    press(/^Try again/);
    expect(await item("Ines Moreau")).toBeTruthy();
    expect(screen.queryByText(/couldn’t load/)).toBeNull();
  });
});

describe("below 1024px", () => {
  const narrow = () => vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("64rem") || query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  }));

  it("the list stands alone; an item opens over the page and Back to the list returns to its line", async () => {
    narrow();
    await show();
    expect(screen.queryByRole("article")).toBeNull();
    fireEvent.click(line("Ana Ruiz"));
    const dialog = await screen.findByRole("dialog", { name: "Contact message from Ana Ruiz" });
    expect(within(dialog).getByText("Could we talk about a story?")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Back to the list" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(line("Ana Ruiz")));
  });

  it("after a decision the next item opens in the same dialog, with the outcome over it", async () => {
    narrow();
    await show();
    fireEvent.click(line("Ana Ruiz"));
    await screen.findByRole("dialog");
    press(/^Archive the message from Ana Ruiz/);
    const next = await screen.findByRole("dialog", { name: "Member review from Ines Moreau" });
    expect(await within(next).findByText("Archived the message from Ana Ruiz.")).toBeTruthy();
  });

  it("once the last one is decided, nothing opens over the page by itself when something new arrives", async () => {
    narrow();
    const view = await show({ inbox: oneOfEach().inbox });
    fireEvent.click(line("Ana Ruiz"));
    await screen.findByRole("dialog");
    press(/^Archive the message from Ana Ruiz/);
    expect(await screen.findByText(/^All done\./)).toBeTruthy();
    await elsewhere(view, { reviews: oneOfEach().reviews });
    await waitFor(() => expect(lines()).toHaveLength(1));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a long queue shows its first stretch, then all of it with the focus on the first new line", async () => {
    narrow();
    await show({ inbox: Array.from({ length: 60 }, (_, i) => message(`i${i}`, `Writer ${i}`, new Date(Date.parse("2026-10-01T12:00:00Z") + i * 3_600_000).toISOString())) });
    expect(lines()).toHaveLength(6);
    press(/^Show all 60/);
    expect(lines()).toHaveLength(60);
    await waitFor(() => expect(document.activeElement).toBe(lines()[6]));
  });
});

describe("how long, and what is next", () => {
  it.each([["2026-12-20T01:00:00", "Today"], ["2026-12-19T23:00:00", "1 day"], ["2026-12-08T12:00:00", "12 days"], ["2026-11-29T12:00:00", "3 weeks"], ["2026-08-20T12:00:00", "4 months"], ["2026-12-25T12:00:00", "Today"]])(
    "%s has waited %s", (at, words) => expect(waited(at, new Date("2026-12-20T12:00:00"))).toBe(words));

  it("opens the one after the decided one, else the one before it, else the first", () => {
    expect(nextOpen(["a", "b", "c"], "b", ["a", "c"])).toBe("c");
    expect(nextOpen(["a", "b", "c"], "c", ["a", "b"])).toBe("b");
    expect(nextOpen([], null, ["x", "y"])).toBe("x");
    expect(nextOpen(["a"], "a", [])).toBeNull();
  });
});
