// The admin pages in a browser (SYE-91), on the built server with the stand-in Cal and the demo community seeded
// (e2e/demo-world.ts): what nobody can click through on the live site without the owner's second factor. Each test waits
// on a role, a status or the address, never on time.
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { APP_ORIGIN } from "../test-built/harness";
import { sendOrigin } from "../scripts/live-check.ts";
import { PASSWORD, startWorld, type World } from "./demo-world";

let world: World;
let admin: Page;
test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });
test.afterEach(async () => { await admin?.setViewportSize({ width: 1280, height: 900 }); });
test.beforeAll(async ({ browser }) => {
  world = await startWorld({ mail: true });
  world.sql("insert into user_roles (user_id, role) values (?, 'admin') on conflict do nothing", world.member(3).id);
  admin = await world.signIn(browser, world.member(3).email, { admin: true });
});
test.afterAll(async () => {
  for (const page of [admin, ...extra]) {
    await page?.context().unrouteAll({ behavior: "ignoreErrors" });
    await page?.context().close();
  }
  await world?.stop();
});

const extra: Page[] = [];
/** A browser page with nobody signed in, sending the app's Origin on its writes. */
async function visitor(browser: Browser) {
  const context = await browser.newContext({ baseURL: world.server.origin });
  await sendOrigin(context, new URL(world.server.origin), APP_ORIGIN);
  const page = await context.newPage();
  extra.push(page);
  return page;
}
const go = async (page: Page, path: string) => {
  const answer = await page.goto(path, { waitUntil: "networkidle" });
  expect(answer?.status(), path).toBe(200);
};
/** Her row group on All members (her row, and her Details and Notes across the table under it), found by the page's own search. */
// The members card shows its table only when it has room for the seven columns (936px: a window over about 1340px);
// narrower, the same members are stacked rows. These flows read the table's cells, so they open it on a wide window.
const WIDE = { width: 1440, height: 900 };
async function memberRow(name: string) {
  await admin.setViewportSize(WIDE);
  await go(admin, "/admin/members");
  await admin.getByRole("searchbox", { name: "Search all members" }).fill(name);
  const row = admin.getByRole("table", { name: "Every member profile" }).getByRole("rowgroup").filter({ has: admin.getByRole("rowheader", { name, exact: true }) });
  await expect(row).toHaveCount(1);
  return row;
}
/** Chooses an option of a design-system select (SelectControl: a listbox, not a native <select>), and waits until it shows it. */
async function choose(field: import("@playwright/test").Locator, option: string) {
  await field.click();
  await field.page().getByRole("option", { name: option, exact: true }).click();
  await expect(field).toContainText(option);
}
/** Answers the page's confirm dialog with its action. */
const confirm = async (page: Page, action: string) => {
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: action, exact: true }).click();
  await expect(dialog).toBeHidden();
};

/** The code in the newest sign-in code email to this address among the mails after the first `after` (the server's mail goes to a file here). */
async function codeFor(email: string, after = 0) {
  let code: string | undefined;
  const newest = () => world.server.mails().slice(after).filter((m) => m.to === email && m.subject === "Your sign-in code").at(-1);
  await expect.poll(() => (code = newest()?.text.match(/^(\d{6})$/m)?.[1])).toBeTruthy();
  return code!;
}

test("an admin sets up two-step sign-in, then signs in with her code and reaches the admin pages", async ({ browser }) => {
  const who = world.member(6);
  world.sql("insert into user_roles (user_id, role) values (?, 'admin') on conflict do nothing", who.id);
  const signIn = async (page: Page) => {
    await go(page, "/auth");
    await page.getByLabel("Email").fill(who.email);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
  };
  const page = await visitor(browser);
  await signIn(page);
  // Before two-step sign-in she lands on My profile, where it is today's one thing to do.
  await page.waitForURL((u) => u.pathname === "/account");
  await expect(page.getByRole("heading", { level: 1, name: who.name })).toBeVisible();
  await page.getByRole("link", { name: /^Set up → Set up two-step sign-in for admin pages/ }).click();
  const settings = page.getByRole("region", { name: "Account settings" });
  await settings.getByRole("button", { name: "Set up two-step sign-in" }).click();
  await settings.getByLabel("Your password").fill(PASSWORD);
  await settings.getByRole("button", { name: "Continue" }).click();
  await expect(settings.getByText(/We’ve emailed a 6-digit code to/)).toBeVisible();
  await settings.getByLabel("The 6-digit code from the email").fill(await codeFor(who.email));
  await settings.getByRole("button", { name: "Turn on" }).click();
  await expect(settings.getByText("Two-step sign-in is on.")).toBeVisible();
  // Proven now, she isn't moved from under it (My profile leads to /admin once the page knows): she goes on herself.
  await expect(page.getByRole("navigation").getByRole("link", { name: "My profile" })).toHaveAttribute("href", "/admin");
  await expect(settings.getByText("Two-step sign-in is on.")).toBeVisible();
  await settings.getByRole("link", { name: "Go to admin" }).click();
  await page.waitForURL((u) => u.pathname === "/admin");

  const again = await visitor(browser);
  const sentBefore = world.server.mails().length;
  await signIn(again);
  await expect(again.getByText(/We’ve emailed you a 6-digit code/)).toBeVisible();
  await again.getByLabel("Code", { exact: true }).fill(await codeFor(who.email, sentBefore));
  await again.getByRole("button", { name: "Log in", exact: true }).click();
  // Her code proves the session, so signing in opens the admin pages (owner's decision, 2026-12-15).
  await again.waitForURL((u) => u.pathname === "/admin");
  await expect(again.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  await go(again, "/admin/applications");
  await expect(again.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
  await expect(again.getByRole("region", { name: "Applications" })).toBeVisible();
});

test("applications: approve one and set her tier, decline one with its email, then undo the decline", async () => {
  await go(admin, "/admin/applications");
  const list = admin.getByRole("region", { name: "Applications" });
  const stella = list.getByRole("article", { name: "Stella Murphy (Demo)" });
  await stella.getByRole("button", { name: "Approve Stella Murphy (Demo)" }).click();
  await confirm(admin, "Approve");
  await expect(stella.getByText("Approved", { exact: true })).toBeVisible();

  const ruth = list.getByRole("article", { name: "Ruth Feldman (Demo)" });
  await ruth.getByRole("button", { name: "Decline Ruth Feldman (Demo)" }).click();
  const dialog = admin.getByRole("alertdialog", { name: "Decline Ruth Feldman (Demo)?" });
  await expect(dialog.getByText("demo-app-06@demo.twc.invalid")).toBeVisible();
  await dialog.getByRole("button", { name: "Decline and send email" }).click();
  await expect(dialog).toBeHidden();
  await expect(ruth.getByText("Declined", { exact: true })).toBeVisible();
  expect(world.sql("select count(*) as n from outbox where recipient = 'demo-app-06@demo.twc.invalid'")).toEqual([{ n: 1 }]);
  await ruth.getByRole("button", { name: /^Undo decline/ }).click();
  await confirm(admin, "Undo decline");
  await expect(ruth.getByText("Pending", { exact: true })).toBeVisible();

  const row = await memberRow("Stella Murphy (Demo)");
  await row.getByText("Details", { exact: true }).click();
  await choose(row.getByRole("combobox", { name: "Tier for Stella Murphy (Demo)" }), "Business");
  await row.getByRole("button", { name: "Save tier" }).click();
  await expect(row.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  });

test("inbox: a visitor's contact message arrives; the admin reads it and archives it", async ({ browser }) => {
  const page = await visitor(browser);
  await go(page, "/contact");
  await page.getByLabel("Your name").fill("Vera Visitor");
  await page.getByLabel("Email").fill("vera@example.test");
  await page.getByLabel("Message").fill("Do you host events in Astoria?");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("status").getByRole("heading", { name: "Thanks for reaching out." })).toBeVisible();

  await go(admin, "/admin/inbox");
  const message = admin.getByRole("article", { name: "Vera Visitor" });
  await message.getByText("Message", { exact: true }).click();
  await expect(message.getByText("Do you host events in Astoria?")).toBeVisible();
  await message.getByRole("button", { name: "Archive the message from Vera Visitor" }).click();
  await expect(message).toBeHidden();
  // The View filter is two pills with counts (FilterPills), not a select.
  const archived = admin.getByRole("group", { name: "View" }).getByRole("button", { name: /^Archived/ });
  await archived.click();
  await expect(archived).toHaveAttribute("aria-pressed", "true");
  await expect(admin.getByRole("article", { name: "Vera Visitor" })).toBeVisible();
});

test("inbox: a partner's button opens the form with her interest chosen, and her inquiry arrives with it", async ({ browser }) => {
  const page = await visitor(browser);
  await go(page, "/partnerships");
  await page.getByRole("link", { name: "View sponsor packages" }).click();
  await expect(page.getByRole("heading", { name: "Sponsor packages" })).toBeInViewport();
  await page.getByRole("link", { name: "Fund a membership" }).click();
  await expect(page.getByRole("heading", { name: "Talk to us" })).toBeInViewport();
  await expect(page.getByRole("combobox", { name: "I’m interested in" })).toHaveText("Funding a membership");
  await page.getByLabel("Your name").fill("Petra Partner");
  await page.getByLabel("Email").fill("petra@example.test");
  await page.getByLabel("What did you have in mind?").fill("One seat for a neighbor.");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Send inquiry" }).click();
  await expect(page.getByRole("status").getByRole("heading", { name: "Thanks for writing." })).toBeInViewport();

  await go(admin, "/admin/inbox");
  const message = admin.getByRole("article", { name: "Petra Partner" });
  await expect(message).toContainText("Partnership: Funding a membership");
  await expect(message.getByRole("link", { name: "petra@example.test" })).toBeVisible();
  await message.getByText("Message", { exact: true }).click();
  await expect(message.getByText("One seat for a neighbor.")).toBeVisible();
});

test("people: a member's neighborhood and tier, a review link, and the members CSV", async () => {
  const row = await memberRow("Adaeze Gallagher (Demo)");
  await row.getByText("Details", { exact: true }).click();
  await choose(row.getByRole("combobox", { name: "Neighborhood for Adaeze Gallagher (Demo)" }), "Sunnyside");
  await row.getByRole("button", { name: "Save", exact: true }).click();
  await expect(row.getByRole("cell", { name: "Sunnyside", exact: true })).toBeVisible();
  await expect(row.getByRole("status").filter({ hasText: "Saved" })).toHaveCount(1);
  await choose(row.getByRole("combobox", { name: "Tier for Adaeze Gallagher (Demo)" }), "Nonprofit");
  await row.getByRole("button", { name: "Save tier" }).click();
  // The neighborhood's "Saved" and now the tier's.
  await expect(row.getByRole("status").filter({ hasText: "Saved" })).toHaveCount(2);

  await row.getByRole("button", { name: "Make review link for Adaeze Gallagher (Demo)" }).click();
  await expect(row.getByRole("textbox", { name: /Shown once/ })).toHaveValue(/\/review\?/);

  const [download] = await Promise.all([admin.waitForEvent("download"), admin.getByRole("button", { name: "Download CSV of members" }).click()]);
  const csv = readFileSync((await download.path())!, "utf8");
  expect(csv.split("\n")[0]).toMatch(/name/i);
  expect(csv).toContain("demo-042@demo.twc.invalid");
});

test("the event editor: who it's for, members, guests and ticketed paid at the door, as the public page shows it", async ({ browser }) => {
  await go(admin, "/admin/events/new");
  const form = admin.getByRole("form", { name: "New event" });
  await form.getByRole("textbox", { name: "Title", exact: true }).fill("Members supper");
  await form.getByRole("textbox", { name: "Starts", exact: true }).fill("2030-03-01T19:00");
  await form.getByRole("textbox", { name: "Ends", exact: true }).fill("2030-03-01T21:00");
  await form.getByRole("textbox", { name: "Address", exact: true }).fill("12 Main St, Astoria");
  await choose(form.getByRole("combobox", { name: "Who can see it" }), "Public");
  await choose(form.getByRole("combobox", { name: "Who it’s for" }), "Included for members of its constellation");
  await form.getByRole("button", { name: "Create and publish" }).click();
  await admin.waitForURL((u) => /^\/admin\/events\/(?!new$)[^/]+$/.test(u.pathname));

  const page = await visitor(browser);
  const facts = async () => {
    await go(page, "/events/members-supper");
    await expect(page.getByRole("heading", { level: 1, name: "Members supper" })).toBeVisible();
    return page.getByText("Who it’s for").locator("..");
  };
  await expect(await facts()).toContainText("GuestsMembers only");
  await expect(page.getByRole("link", { name: "Join to attend" })).toBeVisible();

  const edit = admin.getByRole("form").filter({ has: admin.getByRole("combobox", { name: "Who it’s for" }) });
  const save = async () => {
    const [answer] = await Promise.all([
      admin.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/_serverFn/")),
      edit.getByRole("button", { name: "Save changes" }).click(),
    ]);
    expect(answer.status(), await answer.text()).toBe(200);
    await expect(edit.getByRole("status").filter({ hasText: /^Saved/ })).toHaveCount(1);
  };
  await choose(edit.getByRole("combobox", { name: "Who it’s for" }), "Open to guests");
  await save();
  await expect(await facts()).toContainText("GuestsCome as a guest");

  await choose(edit.getByRole("combobox", { name: "Who it’s for" }), "Ticketed");
  await edit.getByRole("textbox", { name: "Member price" }).fill("$15");
  await edit.getByRole("textbox", { name: "Guest price" }).fill("$30");
  await edit.getByRole("switch", { name: /Paid at the door/ }).click();
  await save();
  const ticketed = await facts();
  await expect(ticketed).toContainText("Member price $15");
  await expect(ticketed).toContainText("Guest price $30");
  await expect(ticketed).toContainText("Pay at the door.");
});

test("forms: a new form, opened; a visitor answers it; the answer shows and its CSV downloads", async ({ browser }) => {
  await go(admin, "/admin/forms");
  await admin.getByRole("button", { name: "New form" }).click();
  const create = admin.getByRole("form", { name: "New form" });
  await create.getByRole("textbox", { name: "Name", exact: true }).fill("Supper club RSVP");
  await create.getByRole("button", { name: "Create form" }).click();
  await admin.waitForURL((u) => /^\/admin\/forms\/[^/]+$/.test(u.pathname));
  await admin.getByRole("tab", { name: "Settings" }).click();
  await admin.getByRole("switch", { name: /Open for answers/ }).click();
  await expect(admin.getByRole("switch", { name: /Open for answers/ })).toBeChecked();

  const page = await visitor(browser);
  await go(page, "/f/supper-club-rsvp");
  await page.getByRole("textbox", { name: /Your name/ }).fill("Gwen Guest");
  await page.getByRole("textbox", { name: /Email/ }).fill("gwen@example.test");
  await page.getByRole("button", { name: "Send" }).click();
  await page.waitForURL((u) => u.pathname === "/f/supper-club-rsvp/thanks");

  // The admin opens the form's answers afresh, as she would after sharing the link.
  await go(admin, `${new URL(admin.url()).pathname}?tab=answers`);
  await expect(admin.getByRole("tabpanel").getByText("gwen@example.test").first()).toBeVisible();
  const [download] = await Promise.all([admin.waitForEvent("download"), admin.getByRole("button", { name: /Download CSV/ }).click()]);
  expect(readFileSync((await download.path())!, "utf8")).toContain("Gwen Guest");
});

test("Monday Highlights: a member with a full star is picked for this Monday", async () => {
  const star = world.member(8);
  world.sql("update profiles set avatar_path = ?, role_title = 'Ceramicist', neighborhood = 'Astoria', tier = 'business', status = 'approved', directory_visible = 1 where id = ?", `${star.id}/a.webp`, star.id);
  const answer = (prompt: string, value: unknown) =>
    world.sql("insert into lexicon_answers (user_id, prompt, value) values (?, ?, ?) on conflict do update set value = excluded.value", star.id, prompt, JSON.stringify(value));
  answer("live_now", { kind: "place", place: "Astoria", country: "USA" });
  answer("grew_up", { kind: "place", place: "Belgrade", country: "Serbia" });
  answer("first_job", { kind: "line", text: "Barista" });
  answer("what_i_do", { kind: "line", text: "I make bowls" });
  answer("project", { kind: "line", text: "A kiln" });
  answer("spot", { kind: "name", name: "The park" });
  answer("book", { kind: "title", title: "Middlemarch" });
  answer("screen", { kind: "title", title: "Fleabag" });
  world.sql("update profiles set looking_for = 'A studio' where id = ?", star.id);

  await go(admin, "/admin/highlights");
  const panel = admin.getByRole("region", { name: "Monday Highlights" });
  await panel.getByRole("button", { name: new RegExp(`^Pick ${star.name.replace(/[()]/g, "\\$&")} for `) }).click();
  await expect(panel.getByText("Picked:")).toBeVisible();
  await expect(panel.getByRole("paragraph").filter({ hasText: "Picked:" })).toContainText(star.name);
});

test("photos: two chosen at once, each given to the person the admin says, saved together, and one taken away again", async () => {
  const { name, id } = world.member(9);
  world.sql("insert into legacy_members (legacy_id, email, full_name) values ('old-olga', 'olga@example.test', 'Olga Oldsite')");
  world.sql("update profiles set avatar_path = null where id = ?", id);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  await go(admin, "/admin/photos");
  const people = admin.getByRole("list", { name: "Members and their photos" });
  await admin.getByLabel("Choose photos").setInputFiles([
    { name: "IMG_2041.png", mimeType: "image/png", buffer: png }, { name: "olga-oldsite.png", mimeType: "image/png", buffer: png },
  ]);
  const queue = admin.getByRole("list", { name: "Photos to save" });
  // One picked from the list, one suggested by its file's name and confirmed.
  await queue.getByRole("combobox", { name: /IMG_2041/ }).fill(name.replace(" (Demo)", ""));
  await admin.getByRole("option", { name: new RegExp(name.replace(/[()]/g, "\\$&")) }).click();
  await queue.getByRole("button", { name: "Yes, Olga Oldsite" }).click();
  await admin.getByRole("button", { name: "Save 2 photos" }).click();
  await expect(admin.getByRole("status").filter({ hasText: "Saved 2 photos." })).toBeVisible();
  expect(world.sql("select avatar_path like id || '/avatar-%' as hers from profiles where id = ?", id)).toEqual([{ hers: 1 }]);
  expect(world.sql("select photo_path like 'waiting-%' as waits from legacy_members where legacy_id = 'old-olga'")).toEqual([{ waits: 1 }]);

  await admin.getByRole("searchbox", { name: "Find someone" }).fill("oldsite");
  const olga = people.getByRole("listitem");
  await expect(olga).toHaveCount(1);
  expect(await olga.locator("img").evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth))).toBeGreaterThan(0);
  await olga.getByRole("button", { name: "Remove Olga Oldsite’s photo" }).click();
  await confirm(admin, "Remove photo");
  await expect(olga.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  expect(world.sql("select photo_path from legacy_members where legacy_id = 'old-olga'")).toEqual([{ photo_path: null }]);
});

test("photos: one waits for an approved applicant, and her new account is asked whether it is her", async ({ browser }) => {
  const email = "nia@example.test";
  world.sql("insert into applications (id, email, full_name, status) values ('app-nia', ?, 'Nia Newcomer', 'approved')", email);
  const picture = readFileSync("src/showcase/assets/member-elena.jpg");
  await go(admin, "/admin/photos");
  await admin.getByLabel("Choose photos").setInputFiles([{ name: "nia-newcomer.jpg", mimeType: "image/jpeg", buffer: picture }]);
  await admin.getByRole("button", { name: "Yes, Nia Newcomer" }).click();
  await admin.getByRole("button", { name: "Save 1 photo" }).click();
  await expect(admin.getByRole("status").filter({ hasText: "Saved Nia Newcomer’s photo." })).toBeVisible();

  const signUp = await fetch(`${world.server.origin}/api/auth/sign-up/email`, {
    method: "POST", headers: { "content-type": "application/json", origin: APP_ORIGIN }, body: JSON.stringify({ name: "Nia Newcomer", email, password: PASSWORD }),
  });
  expect(signUp.status).toBe(200);
  world.sql('update "user" set emailVerified = 1 where email = ?', email); // as her confirmation link does
  const nia = await world.signIn(browser, email);
  extra.push(nia);
  await go(nia, "/account");
  const question = nia.getByRole("region", { name: "Is this you?" });
  const photo = question.getByAltText("The photo the club has for you");
  await expect(photo).toBeVisible();
  expect(await photo.evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth))).toBeGreaterThan(0);
  await question.getByRole("button", { name: "Yes, that’s me" }).click();
  await expect(question).toHaveCount(0);
  await expect(nia.getByRole("button", { name: "Remove portrait" })).toBeVisible();
  expect(world.sql("select p.avatar_path like p.id || '/avatar-%' as hers, a.photo_path as waits from profiles p join applications a on a.user_id = p.id where a.id = 'app-nia'")).toEqual([{ hers: 1, waits: null }]);
});

test("admin activity lists what these flows did", async () => {
  await go(admin, "/admin/activity");
  const list = admin.getByRole("region", { name: "Admin activity" });
  for (const line of [
    /approved Stella Murphy \(Demo\)/i,
    /declined Ruth Feldman \(Demo\)/i,
    /changed Stella Murphy \(Demo\)’s tier from Member to Business/,
    /changed Adaeze Gallagher \(Demo\)’s tier from Member to Nonprofit/,
    /set Adaeze Gallagher \(Demo\)’s neighborhood to Sunnyside/,
    /put Ruth Feldman \(Demo\)’s application back to pending/,
    /created an event/,
    /changed who an event is for/,
    /removed the photo waiting for Olga Oldsite/,
    new RegExp(`picked ${world.member(8).name.replace(/[()]/g, "\\$&")} for Monday Highlights`),
  ]) await expect(list.getByText(line).first()).toBeVisible();
});
