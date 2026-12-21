// /admin in a browser, on the built server with the demo community seeded (e2e/demo-world.ts) and a busy week on top of
// it: every queue holds something, the calendar has a week of events, and the club has a year of growth. Each test waits
// on what the page shows or what the database holds, never on time. With E2E_SHOTS=<dir> it also saves the page, and
// each of its parts, at four widths, to look at.
import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { startWorld, type World } from "./demo-world";

const SHOTS = process.env.E2E_SHOTS;
const DAY = 24 * 60 * 60_000;
const WIDTHS = [1440, 1024, 768, 390];
const PARTS = ["home-waiting", "home-week", "home-community", "home-club", "home-running", "home-lately", "home-everything", "your-profile"];

let world: World;
let admin: Page;
let problems: string[];
test.describe.configure({ mode: "serial" });

/** Days from today at a New York evening hour, in the stand-in Cal's own terms (demo-world.ts). */
const on = (days: number, hours = 0) => (days - 3) * 24 + hours;

/** A week's work on every queue, and what the dashboard counts beside them. All of it is made up. */
function busyWeek(w: World) {
  const now = Date.now(), iso = (daysAgo: number) => new Date(now - daysAgo * DAY).toISOString();
  const message = (kind: string, name: string, text: string, daysAgo: number, over: Record<string, string> = {}) => {
    const row = { kind, name, email: `${name.split(" ")[0]!.toLowerCase()}@example.test`, message: text, created_at: iso(daysAgo), ...over };
    w.sql(`insert into inbox_messages (${Object.keys(row).join(", ")}) values (${Object.keys(row).map(() => "?").join(", ")})`, ...Object.values(row));
  };
  message("contact", "Rosalind Achebe", "Hello! I write for a neighborhood paper in Queens and would love to talk with two or three of your members about opening a studio this winter. Could we find half an hour next week?", 0.1, { topic: "Press" });
  message("partnership", "Ana Ruiz", "We bake for events and would love to supply your next salon.", 1, { business: "Ruiz Bakery", collaboration_type: "supply" });
  message("event_proposal", "Theodora Brandt-Okonkwo", "A pottery evening for twelve, with everyone taking a cup home.", 3, { constellation: "North Brooklyn", event_type: "Workshop" });
  for (const [i, answers] of [{ business_practice: "Moreau Studio", profession_role: "Ceramicist and teacher", website_social: "moreau.example.test" }, { business_practice: "Vega Florals", profession_role: "Florist" }].entries()) {
    const id = w.member(10 + i).id;
    w.sql("insert into member_links (id, member_id, purpose, token_hash, expires_at, used_at) values (?, ?, 'review', ?, ?, ?)", `link-${i}`, id, String(i).repeat(64), iso(-20), iso(2));
    w.sql("insert into member_reviews (link_id, member_id, answers, created_at) values (?, ?, ?, ?)", `link-${i}`, id, JSON.stringify(answers), iso(2 + i));
  }
  const day = (ahead: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now + ahead * DAY);
  w.sql("insert into headshot_bookings (user_id, preferred_date, preferred_time, notes) values (?, ?, 'Morning', 'Natural light, please.')", w.member(12).id, day(9));
  w.sql("insert into headshot_bookings (user_id, preferred_date, preferred_time, status) values (?, ?, 'Afternoon', 'confirmed')", w.member(13).id, day(4));
  w.sql("insert into zoom_hosts (id, user_id, month, topic, note, preferred_date, preferred_time, created_at) values ('zoom-1', ?, ?, 'Pricing handmade work', 'Happy to share my spreadsheet.', ?, '18:30', ?)",
    w.member(14).id, day(35).slice(0, 7), day(35), now - 2 * DAY);
  const monday = (w.sql("select date('now', 'weekday 1', '-7 days') as d")[0] as { d: string }).d;
  w.sql("insert into weekly_questions (week, question, tab) values (?, 'What’s the best thing you made this year?', 'fun') on conflict (week) do update set question = excluded.question", monday);
  for (let i = 0; i < 24; i++) w.sql("insert into weekly_answers (week, user_id, answer) values (?, ?, 'A table for twelve.') on conflict do nothing", monday, w.member(i).id);
  w.sql("insert into monday_highlights (week, member_id) values (?, ?) on conflict do nothing", monday, w.member(5).id);
  for (let i = 0; i < 40; i++) w.sql("insert into room_messages (constellation, channel, author_id, body, created_at) values ('nb', 'general', ?, 'See you Thursday.', ?)", w.member(i % 20).id, iso(i / 6));
  for (const [id, name, status] of [["a1", "Welcome, then a nudge to say hello", "on"], ["a2", "The day before her first event", "draft"]])
    w.sql("insert into automations (id, name, status, graph, created_at, updated_at) values (?, ?, ?, '{\"nodes\":[],\"edges\":[]}', ?, ?)", id, name, status, now, now);
  for (let i = 0; i < 14; i++) w.sql("insert into outbox (kind, recipient, subject, body, status, topic, next_at, created_at, updated_at) values ('email', ?, 'Welcome', 'Hi', 'sent', 'automation:a1', 0, ?, ?)", `sent-${i}@example.test`, now - i * DAY / 3, now - i * DAY / 3);
  // Members joined over the last fourteen months, more of them lately.
  for (let i = 0; i < 92; i++) w.sql("update profiles set member_since = ? where id = ?", iso(420 * (1 - i / 91) ** 1.6 + 1), w.member(i).id);
  for (let i = 0; i < 9; i++) w.sql("update profiles set founding_cohort = 'wq12' where id = ?", w.member(20 + i).id);
  for (let i = 0; i < 41; i++) w.sql("update profiles set founding_cohort = 'nb50' where id = ?", w.member(30 + i).id);
  for (let i = 0; i < 23; i++) w.sql("insert into legacy_members (legacy_id, email, full_name, origin, data) values (?, ?, 'Imported Member', 'test', '{}')", `old-${i}`, `old-${i}@example.test`);
  for (const [i, action] of ["approved", "declined", "note_added", "approved", "neighborhood"].entries())
    w.sql("insert into admin_actions (actor_id, action, member_id, created_at) values (?, ?, ?, ?)", w.member(3).id, action, w.member(40 + i).id, iso(i * 0.7));
}

test.beforeAll(async ({ browser }) => {
  world = await startWorld({
    events: [
      { uid: "studio-hours", title: "Studio hours", hours: on(0, 2), capacity: 20, going: 18 },
      { uid: "founders-walk", title: "Founders’ morning walk", hours: on(1), going: 7 },
      { uid: "salon", title: "Winter salon: pricing the work you make by hand", hours: on(5), capacity: 24, going: 24 },
      { uid: "plant-swap", title: "Plant swap", hours: on(12), capacity: 40, going: 3 },
    ],
  });
  world.sql("insert into user_roles (user_id, role) values (?, 'admin') on conflict do nothing", world.member(3).id);
  busyWeek(world);
  admin = await world.signIn(browser, world.member(3).email, { admin: true });
  problems = [];
  admin.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text()}`); });
  admin.on("pageerror", (e) => problems.push(`uncaught: ${e.message}`));
  admin.on("requestfailed", (r) => { if (!/ERR_ABORTED/.test(r.failure()?.errorText ?? "")) problems.push(`request failed: ${r.url()}`); });
});
test.afterAll(async () => {
  await admin?.context().close();
  await world?.stop();
});
test.afterEach(() => { expect(problems.splice(0)).toEqual([]); });

const open = async () => {
  const answer = await admin.goto("/admin", { waitUntil: "networkidle" });
  expect(answer?.status()).toBe(200);
  await expect(admin.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  for (const part of PARTS) await expect(admin.locator(`#${part}`)).toBeVisible();
  await expect(admin.getByText(/^Loading/)).toHaveCount(0);
};

for (const width of WIDTHS) {
  test(`every part draws at ${width}px and nothing scrolls sideways`, async () => {
    await admin.setViewportSize({ width, height: 900 });
    await open();
    expect(await admin.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    // The page clips what is too wide, so its own scroll width can't tell: no part, nor any text, link or control in one, ends
    // past the window, but for a row made to scroll sideways by itself (the filter pills).
    expect(await admin.evaluate(() => [...document.querySelectorAll("main section, main section :is(h2, h3, p, a, button, svg, li, input)")]
      .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.right > document.documentElement.clientWidth + 1; })
      .filter((el) => { for (let up = el.parentElement; up && up.tagName !== "MAIN"; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowX)) return false; return true; })
      .map((el) => `${el.tagName} ${el.className} ${el.textContent!.slice(0, 40)}`))).toEqual([]);
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await admin.screenshot({ path: `${SHOTS}/home-${width}.png`, fullPage: true });
    for (const part of PARTS) await admin.locator(`#${part}`).screenshot({ path: `${SHOTS}/${part}-${width}.png` });
  });
}

test("an admin has one page: /account leads there, and a link to a card lands on it", async () => {
  await admin.setViewportSize({ width: 1440, height: 900 });
  await admin.goto("/account", { waitUntil: "networkidle" });
  await admin.waitForURL((u) => u.pathname === "/admin");
  await expect(admin.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  await admin.goto("/account#settings", { waitUntil: "networkidle" });
  await admin.waitForURL((u) => u.pathname === "/admin" && u.hash === "#settings");
  await expect(admin.getByRole("heading", { name: "How you sign in" })).toBeInViewport();
  // Her events card shares its name with the club's calendar page: /account#events is hers, /admin#events the club's.
  await admin.goto("/account#events", { waitUntil: "networkidle" });
  await admin.waitForURL((u) => u.pathname === "/admin" && u.hash === "#your-events");
  await expect(admin.locator("#your-events")).toBeInViewport();
  await admin.goto("about:blank"); // an emailed link opens afresh; from /admin itself it would only move within the page
  await admin.goto("/admin#events");
  await admin.waitForURL((u) => u.pathname === "/admin/events");
});

for (const width of WIDTHS) {
  test(`an admin with no membership, at ${width}px: the club, then who she is and how she signs in`, async () => {
    world.sql("update profiles set status = 'pending', catalogue_number = null, member_since = null where id = ?", world.member(3).id);
    await admin.setViewportSize({ width, height: 900 });
    await open();
    const mine = admin.locator("#your-profile");
    await expect(mine.getByText("This account runs the club as an admin.")).toBeVisible();
    await expect(admin.locator("#lexicon, #membership, #market, #guestbook")).toHaveCount(0);
    expect(await admin.evaluate(() => [...document.querySelectorAll("#your-profile :is(section, h2, h3, p, a, button, input)")]
      .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.right > document.documentElement.clientWidth + 1; }).length)).toBe(0);
    if (SHOTS) {
      await admin.screenshot({ path: `${SHOTS}/top-${width}.png` });
      await mine.screenshot({ path: `${SHOTS}/no-membership-${width}.png` });
    }
    if (width !== WIDTHS[0]) return;
    await mine.getByRole("button", { name: "Edit your details" }).first().click();
    await mine.getByLabel("Full name").fill("Vera Admin (Demo)");
    await admin.getByRole("button", { name: "Save changes" }).click();
    await expect(admin.locator(".ahy__name")).toContainText("Vera Admin (Demo)");
    await expect.poll(() => (world.sql("select full_name from profiles where id = ?", world.member(3).id)[0] as { full_name: string }).full_name).toBe("Vera Admin (Demo)");
  });
}
