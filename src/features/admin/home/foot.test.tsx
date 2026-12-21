// @vitest-environment jsdom
// The foot of Home: how the site is running, what happened lately, and the index of every admin page.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { ADMIN_SECTIONS } from "@/app/layout/shell-nav";
import { adminCalEventsQuery } from "@/features/cal/queries";
import { adminActivity, adminCounts, adminHome } from "@/showcase/admin-fixtures";
import { ADMIN_LIST } from "@/showcase/events-fixtures";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
vi.mock("@/features/admin/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));

import { Everything } from "./Everything";
import type { HomeRunning } from "./home";
import { Lately, LATELY } from "./Lately";
import { Running } from "./Running";
import { HOME_EVENTS } from "./Week";

afterEach(() => { cleanup(); fake.reset(); });

type Seed = [readonly unknown[], unknown];
const CAL: Seed = [adminCalEventsQuery(HOME_EVENTS).queryKey, { events: ADMIN_LIST, total: 8, categories: [] }];
const OK = adminHome.running;
const home = (running: Partial<HomeRunning> = {}): Seed => [["admin", "home"], { ...adminHome, running: { ...OK, ...running } }];
const COUNTS: Seed = [["admin", "counts"], adminCounts];
const lines = () => screen.getAllByRole("listitem").map((li) => li.textContent);

describe("Running on its own", () => {
  it("says each thing works, then its figure, and asks for nothing", () => {
    renderWithQueries(<Running />, [home(), CAL]);
    expect(lines()).toEqual([
      "Email is going out. 3 waiting.", "2 automations are on. 14 emails in the last 7 days.", "Gmail is connected.", "The calendar is connected. 8 events coming up.",
    ]);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("tells failed mail from mail that is held up, and where to go", () => {
    renderWithQueries(<Running />, [home({ outbox: { waiting: 9, failedDay: 4, stuck: true } }), CAL]);
    expect(lines()[0]).toMatch(/^4 emails failed in the last day\. 9 waiting\./);
    expect(screen.getByRole("link", { name: "See what failed" }).getAttribute("href")).toBe("/admin/activity?q=gave+up+sending");
    cleanup();
    renderWithQueries(<Running />, [home({ outbox: { waiting: 1, failedDay: 0, stuck: true } }), CAL]);
    expect(lines()[0]).toMatch(/^Email is held up\. 1 waiting\./);
  });

  it("leaves Gmail out when it is off, and says what its loss means when it isn't connected", () => {
    renderWithQueries(<Running />, [home({ gmail: "off" }), CAL]);
    expect(screen.queryByText(/Gmail/)).toBeNull();
    cleanup();
    renderWithQueries(<Running />, [home({ gmail: "disconnected" }), CAL]);
    expect(screen.getByText("Gmail isn’t connected.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Connect it on Mail" }).getAttribute("href")).toBe("/admin/mail");
  });

  it("says when no automation is on", () => {
    renderWithQueries(<Running />, [home({ automations: { on: 0, draft: 1, off: 0, emails7: 0 } }), CAL]);
    expect(lines()[1]).toBe("No automations are on. 1 draft.");
  });

  it("tells of the calendar by whether its events could be read, whatever became of the figures", async () => {
    fake.results = [new Error("down")];
    renderWithQueries(<Running />, [home()]);
    expect(await screen.findByText("The calendar can’t be reached.")).toBeTruthy();
    cleanup();
    fake.reset();
    fake.results = [new Error("offline"), new Error("offline")];
    renderWithQueries(<Running />, [CAL]);
    expect(await screen.findByText("We couldn’t load how the site is running right now.")).toBeTruthy();
    expect(screen.getByText("The calendar is connected.")).toBeTruthy();
  });
});

describe("Lately", () => {
  const log = (entries: typeof adminActivity.entries): Seed => [["admin", "actions", "activity", { query: "", pages: 1 }], { entries, more: false }];

  it("is the newest few: what was done, by whom, and when, with the full date on it", async () => {
    const at = new Date(Date.now() - 2 * 3_600_000 - 1000).toISOString();
    renderWithQueries(<Lately />, [log(Array.from({ length: LATELY + 3 }, (_, i) => ({ key: `a${i}`, at, actor: "Ada Example", text: "approved Priya Shah" })))]);
    await waitFor(() => expect(lines()[0]).toBe("Approved Priya ShahAda Example, 2 hours ago"));
    expect(lines()).toHaveLength(LATELY);
    const time = document.querySelector("time")!;
    expect(time.dateTime).toBe(at);
    expect(time.title).toMatch(/\d{4}, \d+:\d\d/);
    expect(screen.getByRole("link", { name: "All activity" }).getAttribute("href")).toBe("/admin/activity");
  });

  it("says so when nothing has happened", () => {
    renderWithQueries(<Lately />, [log([])]);
    expect(screen.getByText("Nothing has been done here yet.")).toBeTruthy();
  });
});

describe("Everything", () => {
  const hrefs = () => screen.getAllByRole("link").map((a) => a.getAttribute("href"));
  const EVERY = ["/admin/forms", "/admin#your-profile", ...ADMIN_SECTIONS.map((s) => `/admin/${s}`)].sort();

  it("has every admin page once, in its area, and her own profile", () => {
    renderWithQueries(<Everything />, [home(), COUNTS]);
    expect(hrefs().sort()).toEqual(EVERY);
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Inbox", "Automations", "People", "Calendar", "Forms"]);
    const people = screen.getByRole("heading", { level: 3, name: "People" }).parentElement!;
    expect(within(people).getAllByRole("link").map((a) => a.textContent!.replace(/\s+/g, " ").trim())).toEqual([
      "Applications 2 waiting 171", "All members 148", "Photos missing 19", "Newsletter 612", "Monday Highlights", "Neighborhoods 41",
    ]);
  });

  it("leaves Mail out while it isn't set up", () => {
    renderWithQueries(<Everything />, [home(), [["admin", "counts"], { ...adminCounts, mail: false }]]);
    expect(hrefs()).not.toContain("/admin/mail");
  });

  it("keeps every link when the figures don't come", async () => {
    fake.results = [new Error("offline"), new Error("offline")];
    renderWithQueries(<Everything />, [COUNTS]);
    expect(await screen.findByText("We couldn’t load the figures right now.")).toBeTruthy();
    expect(hrefs().sort()).toEqual(EVERY);
  });
});
