// The member flows in a browser, on the built server with the demo community seeded (e2e/demo-world.ts). Each test
// waits on what the page reads or says, never on time. The first runs the after-deploy live check's own member walk
// (scripts/live-check.ts), so CI proves that script against every build too.
import { expect, test, type Page } from "@playwright/test";
import { APP_ORIGIN } from "../test-built/harness";
import { bringAGuestOn, memberSteps } from "../scripts/live-check.ts";
import { Runner } from "../scripts/live-check-core.ts";
import { COFFEE_EVENT, PASSWORD, startWorld, type World } from "./demo-world";

let world: World;
test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });
test.beforeAll(async () => {
  world = await startWorld();
  // A Guest reads the members, and everyone the posts, of her own constellation: the owner, the reader, the Guest and the one who
  // signs in from the owner's page all live in North Brooklyn.
  for (const i of [1, 2, 4, 5]) world.sql("update profiles set neighborhood = 'Greenpoint' where id = ?", world.member(i).id);
});
test.afterAll(async () => {
  for (const page of pages.values()) {
    await page.context().unrouteAll({ behavior: "ignoreErrors" });
    await page.context().close();
  }
  await world?.stop();
});

const go = async (page: Page, path: string) => {
  const answer = await page.goto(path, { waitUntil: "networkidle" });
  expect(answer?.status(), path).toBe(200);
};

test("the live check's member walk: sign in, the Lexicon round trip, a market listing, card turns, profile tabs, Share, sign out", async ({ browser }) => {
  const owner = world.member(0);
  const context = await browser.newContext({ baseURL: world.server.origin });
  const { sendOrigin } = await import("../scripts/live-check.ts");
  await sendOrigin(context, new URL(world.server.origin), APP_ORIGIN);
  const page = await context.newPage();
  const lines: string[] = [];
  const runner = new Runner([PASSWORD], (l) => lines.push(l));
  const ok = await runner.run(memberSteps(page, new URL(world.server.origin), { email: owner.email, password: PASSWORD }, runner, APP_ORIGIN));
  expect(ok, lines.join("\n")).toBe(true);
  expect(runner.undone.filter((u) => !u.ok)).toEqual([]);
  await context.unrouteAll({ behavior: "ignoreErrors" });
  await context.close();
});

// SYE-101: the live check's test member is made for the run (docs/LAUNCH.md), so she has nothing filled in: no
// Lexicon answer, nothing picked for her card, no photo, not in the directory. Her card has no back until the walk's
// trial answers give it one, and every step has to hold for her as it does for a demo member.
test("the live check's member walk for a brand-new member with an empty profile", async ({ browser }) => {
  const email = "fresh-member@load.test";
  const signUp = await fetch(`${world.server.origin}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: APP_ORIGIN },
    body: JSON.stringify({ name: "Fresh Member", email, password: PASSWORD }),
  });
  expect(signUp.status, await signUp.text()).toBe(200);
  // As the confirmation link and an admin's approve in People would: the approval trigger gives her a catalogue number.
  world.sql('update "user" set emailVerified = 1 where email = ?', email);
  world.sql(`update profiles set status = 'approved' where id = (select id from "user" where email = ?)`, email);
  const [fresh] = world.sql(
    `select p.card_prompts as picks, p.directory_visible as listed, (select count(*) from lexicon_answers a where a.user_id = p.id) as answers
       from profiles p join "user" u on u.id = p.id where u.email = ?`, email,
  ) as { picks: string; listed: number; answers: number }[];
  expect(fresh).toEqual({ picks: "[]", listed: 0, answers: 0 });
  const context = await browser.newContext({ baseURL: world.server.origin });
  const { sendOrigin } = await import("../scripts/live-check.ts");
  await sendOrigin(context, new URL(world.server.origin), APP_ORIGIN);
  const page = await context.newPage();
  const lines: string[] = [];
  const runner = new Runner([PASSWORD], (l) => lines.push(l));
  const ok = await runner.run(memberSteps(page, new URL(world.server.origin), { email, password: PASSWORD }, runner, APP_ORIGIN));
  expect(ok, lines.join("\n")).toBe(true);
  expect(runner.undone.filter((u) => !u.ok)).toEqual([]);
  expect(lines.join("\n")).toContain("front only: nothing on her card's back yet");
  await context.unrouteAll({ behavior: "ignoreErrors" });
  await context.close();
});

/** Pages kept signed in across the tests: the owner of the profile the others read, a reader, an admin. */
const pages = new Map<string, Page>();
const as = async (browser: import("@playwright/test").Browser, who: "owner" | "reader" | "admin" | "guest") => {
  const index = { owner: 1, reader: 2, admin: 3, guest: 4 }[who];
  if (!pages.has(who)) pages.set(who, await world.signIn(browser, world.member(index).email));
  return pages.get(who)!;
};
const ANSWER = "I throw porcelain for restaurants";
const profileOf = (page: Page) => go(page, `/members/${world.member(1).slug}`);
/** A page of her book, or a section after it (they are all open; the index only leads to them). */
const part = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

test("a member saves a Lexicon answer for her card: it shows on her card's back and on her profile", async ({ browser }) => {
  const page = await as(browser, "owner");
  const owner = world.member(1);
  await go(page, "/account");
  const lexicon = page.getByRole("region", { name: "Your lexicon" });
  // Each question is typed in its own row.
  const field = lexicon.getByLabel("★ What do you do, in one line?", { exact: true });
  await field.fill(ANSWER);
  await field.locator("xpath=ancestor::div[contains(concat(' ', @class, ' '), ' grid ')][1]").getByRole("checkbox", { name: /Show on my card/ }).check();
  // Leaving the row saves it (no Save button to press).
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(lexicon.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();

  await page.getByRole("button", { name: "View directory card" }).first().click();
  const dialog = page.getByRole("dialog", { name: owner.name });
  await dialog.getByRole("button", { name: `Turn over: read ${owner.first}’s lexicon` }).click();
  await expect(dialog.locator(".lex-back")).toContainText(ANSWER);
  await dialog.getByRole("button", { name: "Close your directory card" }).click();

  await profileOf(page);
  await expect(page.getByRole("heading", { level: 1, name: owner.name })).toBeVisible();
  await expect(part(page, "My business")).toContainText(ANSWER);
});

// The unit tests draw the map on a stand-in for MapLibre; this is the real one, under the built site's CSP.
test("the directory's map draws its members, zooms to a constellation by its name and opens a profile from a star", async ({ browser }) => {
  const page = await as(browser, "reader");
  const problems: string[] = [];
  const hear = (m: { type: () => string; text: () => string }) => { if (m.type() === "error" && !/openfreemap/.test(m.text())) problems.push(m.text()); };
  page.on("console", hear);
  await go(page, "/directory");
  const map = page.getByRole("img", { name: /^Map of New York/ });
  await expect(map.locator("canvas")).toBeVisible();
  await expect(map.locator(".mk").first()).toBeVisible();
  await map.locator('[data-callout="nb"]').click();
  await expect(page.getByRole("combobox", { name: "Constellation" })).toHaveText("North Brooklyn");
  await expect(map.locator(".dmap-hood")).toHaveText(["Greenpoint", "Williamsburg", "Bushwick"]);
  await map.locator(".mk.is-on").first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  page.off("console", hear);
  expect(problems).toEqual([]);
});

test("another member reads her answer in the directory's dialog, opens her profile and goes to each page, shares it, introduces her, and leaves a note she approves", async ({ browser }) => {
  const page = await as(browser, "reader");
  const owner = world.member(1);
  const reader = world.member(2);
  await go(page, "/directory");
  await page.getByRole("searchbox").fill(owner.name.replace(" (Demo)", ""));
  const card = page.getByRole("article", { name: owner.name, exact: true });
  await card.getByRole("button", { name: /^View profile/ }).click();
  const profile = page.getByRole("dialog", { name: owner.name });
  await expect(profile.locator("dl")).toContainText(ANSWER);
  await profile.getByRole("link", { name: /^Learn more about / }).click();
  await expect(page).toHaveURL(new RegExp(`/members/${owner.slug}$`));
  await expect(page.getByRole("heading", { level: 1, name: owner.name })).toBeVisible();

  // The Guestbook joins the others once its own read answers.
  await expect(part(page, "Guestbook")).toBeVisible();
  const index = page.getByRole("navigation", { name: /pages$/ }).getByRole("link");
  for (const link of await index.all()) {
    await link.click();
    const anchor = (await link.getAttribute("href"))!;
    await expect(page).toHaveURL(new RegExp(`${anchor}$`));
    await expect(page.locator(anchor)).toBeInViewport();
  }

  await page.getByRole("button", { name: "Share", exact: true }).first().click();
  const share = page.getByRole("dialog", { name: /^Share .* profile$/ });
  await expect(share.getByLabel("Profile link")).toHaveValue(`${APP_ORIGIN}/members/${owner.slug}`);
  await share.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "I know someone" }).click();
  const intro = page.getByRole("dialog", { name: `Introduce ${owner.first}` });
  await intro.getByLabel("Introduce her to").click();
  await page.getByRole("option").filter({ hasNotText: "Choose a member" }).first().click();
  await intro.getByLabel("Why they should meet (optional)").fill("You both work with clay.");
  await intro.getByRole("button", { name: "Send introduction" }).click();
  await expect(intro.getByRole("status")).toContainText(`We emailed ${owner.first}`);
  await page.keyboard.press("Escape");

  const book = part(page, "Guestbook");
  await book.getByLabel(`Leave ${owner.first} a note`).fill("Your mugs are on every table I love.");
  await book.getByRole("button", { name: "Send note" }).click();
  await expect(book.getByText(`Only you and ${owner.first} can see it until she approves it.`)).toBeVisible();

  const ownerPage = await as(browser, "owner");
  await go(ownerPage, "/account");
  await ownerPage.getByRole("button", { name: `Approve: the note from ${reader.name}` }).click();
  await expect(ownerPage.getByRole("button", { name: `Approve: the note from ${reader.name}` })).toHaveCount(0);

  await profileOf(page);
  await expect(part(page, "Guestbook")).toContainText("Your mugs are on every table I love.");
});

test("a market listing: she adds it, another member sees it on her profile, she removes it and it is gone", async ({ browser }) => {
  const page = await as(browser, "owner");
  const reader = await as(browser, "reader");
  const title = "Hand-thrown mugs, set of four";
  await go(page, "/account");
  const market = page.getByRole("region", { name: "Your market" });
  await market.getByRole("button", { name: "Add a listing" }).click();
  const form = market.getByRole("form", { name: "New listing" });
  await form.getByLabel("Title", { exact: true }).fill(title);
  await form.getByRole("button", { name: "Save listing" }).click();
  const row = market.getByRole("list", { name: "Your listings" }).getByRole("listitem").filter({ hasText: title });
  await expect(row).toBeVisible();

  await profileOf(reader);
  await expect(part(reader, `${world.member(1).first}’s market`)).toContainText(title);

  await row.getByRole("button", { name: "Remove" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove listing" }).click();
  await expect(row).toHaveCount(0);
  await profileOf(reader);
  await reader.waitForLoadState("networkidle"); // its own read has answered: the section would be there by now
  await expect(part(reader, `${world.member(1).first}’s market`)).toHaveCount(0);
});

test("an article: she writes and publishes it, and another member reads it on her profile and in the feed", async ({ browser }) => {
  const page = await as(browser, "owner");
  const reader = await as(browser, "reader");
  const title = "What a pop-up taught me about pricing";
  await go(page, "/my-articles");
  await page.getByRole("button", { name: "Write an article" }).click();
  const editor = page.getByRole("form", { name: "New article" });
  await editor.getByLabel("Title").fill(title);
  await editor.getByLabel("Your article").fill("Three weekends, one folding table, and the number I should have charged from the start.");
  await editor.getByRole("button", { name: "Save as draft" }).click();
  const item = page.getByRole("listitem").filter({ hasText: title });
  await expect(item).toContainText("Draft");
  await item.getByRole("button", { name: "Publish" }).click();
  await expect(item).toContainText("Published");

  await profileOf(reader);
  await part(reader, "Articles").getByRole("link", { name: title }).click();
  await expect(reader.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await go(reader, "/feed");
  await expect(reader.getByRole("article", { name: `Article from ${world.member(1).name}` }).first()).toContainText(title);
});

test("the weekly question: an admin sets it, a member answers it in the feed, and another member sees her answer there and on her profile", async ({ browser }) => {
  world.sql("insert into user_roles (user_id, role) values (?, 'admin') on conflict do nothing", world.member(3).id);
  const admin = await as(browser, "admin");
  const question = "Coffee or tea before a market day?";
  await go(admin, "/admin/question");
  await admin.getByLabel("Question", { exact: true }).fill(question);
  await admin.getByLabel("Choice 1").fill("Coffee");
  await admin.getByLabel("Choice 2").fill("Tea");
  await admin.getByRole("button", { name: "Save question" }).click();
  await expect(admin.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();

  const page = await as(browser, "owner");
  await go(page, "/feed");
  await page.getByRole("button", { name: "Tea", exact: true }).click();
  await expect(page.getByRole("button", { name: "Tea", exact: true })).toHaveAttribute("aria-pressed", "true");

  // The feed lists the other members' answers: the reader sees hers there, and on her profile.
  const reader = await as(browser, "reader");
  await go(reader, "/feed");
  await expect(reader.getByRole("list", { name: "Members’ answers" })).toContainText(world.member(1).name);
  await expect(reader.getByRole("list", { name: "Members’ answers" })).toContainText("Tea");
  await profileOf(reader);
  // On her cover: "This week", the question and her answer.
  const week = reader.locator("figure.lex-week");
  await expect(week).toContainText(question);
  await expect(week.locator("blockquote")).toHaveText("Tea");
});

test("Bring a guest, as the live check reads it: nothing while the waiver is unwritten, the form once an admin writes it, never sent", async ({ browser }) => {
  const page = await as(browser, "reader");
  world.sql("delete from guest_waiver");
  await go(page, `/events/${COFFEE_EVENT}`);
  await expect(page.getByRole("heading", { level: 1, name: "Coffee Connection" })).toBeVisible();
  expect(await bringAGuestOn(page)).toBe("off");
  world.sql("insert into guest_waiver (id, body) values (1, ?)", "Guests come as a member's friend and look after themselves.");
  try {
    await go(page, `/events/${COFFEE_EVENT}`);
    await expect(page.getByRole("region", { name: "Bring a guest" })).toBeVisible();
    expect(await bringAGuestOn(page)).toBe("open");
    expect(world.sql("select count(*) as n from guest_invitations")).toEqual([{ n: 0 }]);
  } finally {
    world.sql("delete from guest_waiver");
  }
});

test("the guest tier: the directory of her own constellation and nobody elsewhere, and the feed's composer locked in the words the tiers give", async ({ browser }) => {
  world.sql("update profiles set tier = 'guest' where id = ?", world.member(4).id);
  const elsewhere = world.member(6);
  world.sql("update profiles set neighborhood = 'Astoria' where id = ?", elsewhere.id);
  const page = await as(browser, "guest");
  await go(page, "/directory");
  await expect(page.getByText("North Brooklyn only")).toBeVisible();
  const search = page.getByRole("searchbox");
  await search.fill(world.member(1).name.replace(" (Demo)", ""));
  await expect(page.getByRole("article", { name: world.member(1).name, exact: true })).toBeVisible();
  await search.fill(elsewhere.name.replace(" (Demo)", ""));
  await expect(page.getByText("No members match yet.")).toBeVisible();
  await search.fill("");
  await page.getByRole("combobox", { name: "Constellation" }).click();
  await page.getByRole("option", { name: "Western Queens" }).click();
  await expect(page.getByText("Western Queens members see each other")).toBeVisible();
  expect((await page.goto(`/members/${elsewhere.slug}`))?.status()).toBe(404);
  await profileOf(page);
  await expect(page.getByRole("heading", { level: 1, name: world.member(1).name })).toBeVisible();
  await expect(page.getByRole("button", { name: "Book a coffee" })).toHaveCount(0);
  await go(page, "/feed");
  await expect(page.getByText("News feed posts come with Member. Become a Member.")).toBeVisible();
  await expect(page.getByRole("article").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Comment/ })).toHaveCount(0);
});

test("two members talk in a chat room: a message arrives by itself, online is opt-in, and a private room opens only to who joined", async ({ browser }) => {
  const [a, b] = [world.member(1), world.member(2)];
  for (const m of [a, b]) world.sql("update profiles set tier = 'member', neighborhood = 'Greenpoint' where id = ?", m.id);
  const [anna, bea] = [await as(browser, "owner"), await as(browser, "reader")];
  await go(anna, "/rooms");
  await go(bea, "/rooms");
  await expect(bea.getByRole("log", { name: "Messages in General chat" })).toContainText("Nothing here yet.");
  await anna.getByRole("textbox", { name: "Message" }).fill("Anyone for coffee on Friday?");
  await anna.getByRole("button", { name: "Send", exact: true }).click();
  await expect(anna.getByRole("log")).toContainText("Anyone for coffee on Friday?");
  await expect(bea.getByRole("log")).toContainText("Anyone for coffee on Friday?", { timeout: 20_000 });
  expect(world.sql("select count(*) as n from room_presence")).toEqual([{ n: 0 }]);
  await anna.getByRole("switch", { name: "Show me as online" }).click();
  await expect.poll(() => world.sql("select user_id from room_presence")).toEqual([{ user_id: a.id }]);

  for (const page of [anna, bea]) {
    await page.getByRole("group", { name: "Channels" }).getByRole("button", { name: /^Moms/ }).click();
    await expect(page.getByRole("button", { name: "Join this room" })).toBeVisible();
    expect(page.url()).not.toContain("moms");
  }
  await anna.getByRole("button", { name: "Join this room" }).click();
  await anna.getByRole("alertdialog").getByRole("button", { name: "Join this room" }).click();
  await anna.getByRole("textbox", { name: "Message" }).fill("Only for this room");
  await anna.getByRole("button", { name: "Send", exact: true }).click();
  await expect(anna.getByRole("log", { name: "Messages in Moms" })).toContainText("Only for this room");
  await go(bea, "/rooms");
  await bea.getByRole("group", { name: "Channels" }).getByRole("button", { name: /^Moms/ }).click();
  await expect(bea.getByRole("button", { name: "Join this room" })).toBeVisible();
  await expect(bea.getByText("Only for this room")).toHaveCount(0);
});

test("a Member of another constellation finds the owner in the directory and opens her page, and never sees her posts", async ({ browser }) => {
  const [owner, far] = [world.member(1), world.member(6)];
  world.sql("update profiles set tier = 'member', neighborhood = 'Astoria' where id = ?", far.id);
  world.sql("insert into feed_posts (id, author_id, kind, body, created_at) values ('reach-post', ?, 'update', 'Only for North Brooklyn', ?)", owner.id, new Date().toISOString());
  const page = await world.signIn(browser, far.email);
  await go(page, "/directory");
  await page.getByRole("searchbox").fill(owner.name.replace(" (Demo)", ""));
  await expect(page.getByRole("article", { name: owner.name, exact: true })).toBeVisible();
  await expect(page.getByText("Western Queens only", { exact: true })).toHaveCount(0);
  expect((await page.goto(`/members/${owner.slug}`, { waitUntil: "networkidle" }))?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: owner.name })).toBeVisible();
  await go(page, "/feed?post=reach-post");
  await expect(page.getByText("We couldn’t find that post")).toBeVisible();
  await expect(page.getByText("Only for North Brooklyn")).toHaveCount(0);
  const reader = await as(browser, "reader");
  await go(reader, "/feed?post=reach-post");
  await expect(reader.getByText("Only for North Brooklyn").first()).toBeVisible();
  world.sql("delete from feed_posts where id = 'reach-post'");
  await page.context().unrouteAll({ behavior: "ignoreErrors" });
  await page.context().close();
});

test("a visitor gets the 404 for a member's page, signs in from it, and lands back on that page", async ({ browser }) => {
  const owner = world.member(1);
  const reader = world.member(5);
  const context = await browser.newContext({ baseURL: world.server.origin });
  const { sendOrigin } = await import("../scripts/live-check.ts");
  await sendOrigin(context, new URL(world.server.origin), APP_ORIGIN);
  const page = await context.newPage();
  const answer = await page.goto(`/members/${owner.slug}`, { waitUntil: "networkidle" });
  expect(answer?.status()).toBe(404);
  await page.getByRole("navigation", { name: "Try instead" }).getByRole("link", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/auth\?next=/);
  await page.getByLabel("Email").fill(reader.email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/members/${owner.slug}$`));
  await expect(page.getByRole("heading", { level: 1, name: owner.name })).toBeVisible();
  await context.unrouteAll({ behavior: "ignoreErrors" });
  await context.close();
});
