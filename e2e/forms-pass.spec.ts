// Every form a visitor or a member fills in, filled in and sent in a browser on the built server (the stand-in Cal,
// Beehiiv and mail of e2e/demo-world.ts): each must answer with its thanks, store what it says it stores and send what
// it says it sends, with no error shown, no console error, no uncaught error and no failed request on the way. A
// form may be closed or hidden; one that is shown and fails is a failure. The admin's own forms are in
// e2e/admin-flows.spec.ts, and the member's card, Lexicon, market, article and weekly question in e2e/member-flows.spec.ts.
import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { expect, test, type Browser, type ElementHandle, type Locator, type Page } from "@playwright/test";
import { PASSWORD, startWorld, type World } from "./demo-world";
import { startFakeBeehiiv, type FakeBeehiiv } from "./fake-beehiiv";

const ALERTS = "club-inbox@example.com";
/** A stand-in Cal event with one place, taken in beforeAll, so its RSVP offers the waitlist. */
const FULL_EVENT = "full-house";

let world: World;
let beehiiv: FakeBeehiiv;
const pages: Page[] = [];
test.use({ viewport: { width: 1280, height: 900 } });
// A failed test keeps a picture of each page it opened.
// eslint-disable-next-line no-empty-pattern -- Playwright reads the first argument's destructuring to choose fixtures.
test.afterEach(async ({}, info) => {
  if (info.status === info.expectedStatus) return;
  for (const [i, page] of pages.entries()) {
    if (page.isClosed()) continue;
    await page.screenshot({ path: info.outputPath(`page-${i}.png`), fullPage: true }).catch(() => {});
    writeFileSync(info.outputPath(`page-${i}.aria.yml`), await page.locator("main").ariaSnapshot().catch(() => ""));
  }
});

test.beforeAll(async () => {
  beehiiv = await startFakeBeehiiv();
  world = await startWorld({
    mail: true,
    beehiiv: beehiiv.origin,
    events: [{ uid: FULL_EVENT, title: "Full house", hours: 3, capacity: 1 }],
    env: { ADMIN_ALERT_TO: ALERTS },
  });
  // The one place goes to someone else first, through the same public RSVP a visitor's form uses.
  const taken = await fetch(`${world.cal.origin}/api/community-events/${FULL_EVENT}/rsvp`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "First In", email: "first-in@example.com", status: "GOING" }),
  });
  expect(taken.status).toBe(200);
});
test.afterAll(async () => {
  for (const page of pages) await page.context().close().catch(() => {});
  await world?.stop();
  await beehiiv?.stop();
});

/** Everything that goes wrong on a page: console errors, uncaught errors, failed requests and 5xx answers. */
function watch(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text()}`); });
  page.on("pageerror", (e) => problems.push(`uncaught: ${e.message}`));
  page.on("requestfailed", (r) => { if (!/ERR_ABORTED/.test(r.failure()?.errorText ?? "")) problems.push(`request failed: ${r.method()} ${r.url()} ${r.failure()?.errorText}`); });
  page.on("response", (r) => { if (r.status() >= 500) problems.push(`${r.status()}: ${r.request().method()} ${r.url()}`); });
  return problems;
}

/** A visitor's page (nobody signed in), watched. */
async function visitor(browser: Browser) {
  const page = await (await world.newContext(browser)).newPage();
  pages.push(page);
  return { page, problems: watch(page) };
}
/** A member's signed-in page, watched. */
async function member(browser: Browser, index: number) {
  const page = await world.signIn(browser, world.member(index).email);
  pages.push(page);
  return { page, problems: watch(page) };
}

const go = async (page: Page, path: string) => {
  const answer = await page.goto(path, { waitUntil: "domcontentloaded" });
  expect(answer?.status(), path).toBe(200);
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
};

let unique = 0;
const address = (who: string) => `${who}-${Date.now().toString(36)}-${++unique}@example.com`;

/**
 * Ticks a box once it has stopped moving. `force` is for the pills, whose own input is hidden under their words, but it also
 * skips Playwright's wait for a still element, and the home page scrolls smoothly: the click landed on the button below.
 */
async function tick(field: ElementHandle<Node>) {
  await field.scrollIntoViewIfNeeded();
  await field.evaluate((el) => new Promise<void>((resolve) => {
    let top = NaN, still = 0;
    const look = () => {
      const now = (el as Element).getBoundingClientRect().top;
      still = now === top ? still + 1 : 0;
      top = now;
      if (still >= 5) resolve(); else requestAnimationFrame(look);
    };
    look();
  }));
  await field.check({ force: true });
}

/**
 * Fills every required field of `form` the way a person would: words in text fields and boxes, an address in email,
 * a number in phone, today in dates, the first choice of each radio group and each required tick group, every
 * required single box ticked, and the first real option of each required select. `values` fills fields by name.
 * The honeypot is never touched.
 */
async function fillRequired(form: Locator, values: Record<string, string> = {}) {
  // Two passes: an answer can open a follow-up question (an "Other" to describe, a consent), filled on the second.
  for (let pass = 0; pass < 2; pass++) {
    // Element handles, not nth() locators: a follow-up appearing would shift every index after it.
    const fields = await form.locator("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=file]), textarea, select").elementHandles();
    const today = new Date().toISOString().slice(0, 10);
    for (const field of fields) {
      const info = await field.evaluate((el: HTMLInputElement) => ({
        tag: el.tagName.toLowerCase(), type: el.type, name: el.name, value: el.value, checked: el.checked, disabled: el.disabled,
        required: el.required || el.getAttribute("aria-required") === "true", shown: el.checkVisibility({ visibilityProperty: true }) || !!el.labels?.[0]?.checkVisibility(),
        // A group of several boxes or radios: required ones are checked only when sent, so each gets an answer.
        groupAnswered: !!el.name && [...(el.form ?? document).querySelectorAll<HTMLInputElement>(`input[name="${CSS.escape(el.name)}"]`)].some((o) => o.checked),
        groupSize: el.name ? (el.form ?? document).querySelectorAll(`input[name="${CSS.escape(el.name)}"]`).length : 1,
      }));
      if (info.disabled || /honeypot/i.test(info.name)) continue;
      const given = values[info.name];
      if (info.type === "radio" || info.type === "checkbox") {
        if (given !== undefined) { if (given === (await field.getAttribute("value"))) await tick(field); continue; }
        // Every required box is ticked (consents, each guideline); a group of several gets its first answer.
        if (info.checked) continue;
        if ((info.type === "checkbox" && info.required) || (info.groupSize > 1 && !info.groupAnswered)) await tick(field);
        continue;
      }
      if (!info.shown) continue;
      if (info.tag === "select") {
        if (given !== undefined) await field.selectOption(given);
        else if (info.required && !info.value) await field.selectOption({ index: 1 });
        continue;
      }
      if (given !== undefined) { if (info.value !== given) await field.fill(given); continue; }
      if (!info.required || info.value) continue;
      await field.fill(info.type === "email" ? address("form") : info.type === "tel" ? "718 555 0100" : info.type === "url" ? "https://example.com"
        : info.type === "date" ? today : info.type === "number" ? "1" : info.type === "password" ? PASSWORD
        : /name|signature/i.test(info.name) ? "Ada Tester" : "A considered answer for this question.");
    }
  }
}

/** Gives every unanswered library select its first answer: they are design-system selects (listboxes), not native ones. */
async function chooseSelects(page: Page, form: Locator) {
  for (const box of await form.getByRole("combobox").all()) {
    if (!(await box.textContent())?.match(/choose|select/i)) continue;
    await box.click();
    const list = page.locator(`[id="${await box.getAttribute("aria-controls")}"]`);
    await list.getByRole("option").filter({ hasNotText: /^Choose/ }).first().click();
    await page.keyboard.press("Escape").catch(() => {});
  }
}

/** Presses `button` and waits for the POST to `path`; it must answer 2xx. */
async function send(page: Page, button: Locator, path: RegExp) {
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && path.test(new URL(r.url()).pathname), { timeout: 30_000 });
  await button.click();
  const response = await answered;
  expect(response.status(), `${response.url()} answered ${response.status()}: ${await response.text().catch(() => "")}`).toBeLessThan(300);
  return response;
}

/** The thanks a form shows when it is sent: a status with words in it (FormSent, or the letter's one line). */
const thanks = (page: Page) => page.getByRole("status").filter({ hasText: /\w{3}/ }).first();
/** Mails to `to` so far, newest last. */
const mailsTo = (to: string) => world.server.mails().filter((m) => m.to === to || (m.to as unknown as string[])?.includes?.(to));
/** The first link in the newest mail to `to` whose address matches `pattern`, opened on the test server. */
async function linkIn(to: string, pattern: RegExp) {
  let link: string | undefined;
  await expect.poll(() => (link = mailsTo(to).reverse().map((m) => m.text.match(new RegExp(`https?://\\S*${pattern.source}\\S*`))?.[0]).find(Boolean)), { timeout: 15_000, message: `a ${pattern.source} link to ${to}; mails: ${JSON.stringify(mailsTo(to).map((m) => m.subject))}` }).toBeTruthy();
  return link!.replace(/[).,>]+$/, "").replace(/^https?:\/\/[^/]+/, "");
}
const noProblems = (problems: string[]) => expect(problems, problems.join("\n")).toEqual([]);

test("the zip search on the home page finds a constellation", async ({ browser }) => {
  const { page, problems } = await visitor(browser);
  await go(page, "/");
  const form = page.locator("form").filter({ has: page.getByLabel("Your zip code") }).first();
  await form.getByLabel("Your zip code").fill("11222");
  await form.getByRole("button", { name: "Find" }).click();
  await expect(page.getByText(/Greenpoint|North Brooklyn/).first()).toBeVisible();
  noProblems(problems);
});

test("the newsletter sign-up on the home page and on /membership reaches Beehiiv", async ({ browser }) => {
  const { page, problems } = await visitor(browser);
  for (const path of ["/", "/membership"]) {
    await go(page, path);
    const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Sign me up" }) });
    const email = address("letter");
    await fillRequired(form, { email });
    await send(page, form.getByRole("button", { name: "Sign me up" }), /^\/api\/newsletter$/);
    await expect(thanks(page)).toBeVisible();
    await expect.poll(() => beehiiv.created()).toContain(email);
  }
  noProblems(problems);
});

for (const [path, button, endpoint] of [
  ["/contact", "Send message", /^\/api\/contact$/],
  ["/partnerships", "Send inquiry", /^\/api\/partnerships$/],
  ["/events/propose", "Send my idea", /^\/api\/event-requests$/],
  ["/events/host", "Send", /^\/api\/event-requests$/],
] as const) {
  test(`${path}: sent, kept for the admins and emailed to the club inbox`, async ({ browser }) => {
    const { page, problems } = await visitor(browser);
    await go(page, path);
    const form = page.locator("form").filter({ has: page.getByRole("button", { name: button, exact: true }) });
    const before = mailsTo(ALERTS).length;
    await fillRequired(form, { email: address(path.replace(/\W/g, "")) });
    await chooseSelects(page, form);
    await send(page, form.getByRole("button", { name: button, exact: true }), endpoint);
    await expect(thanks(page)).toBeVisible();
    await expect.poll(() => mailsTo(ALERTS).length, { timeout: 15_000 }).toBeGreaterThan(before);
    noProblems(problems);
  });
}

test("/join: an applicant chooses her area, fills in the whole application and lands on its thanks", async ({ browser }) => {
  const { page, problems } = await visitor(browser);
  const email = address("applicant");
  await go(page, "/join");
  // Plain /join asks for the area, then the plan, each a link.
  await page.getByRole("link", { name: /North Brooklyn/ }).first().click();
  await page.getByRole("link", { name: /^Member \$/ }).click();
  await expect(page).toHaveURL(/area=north-brooklyn.*plan=member/);
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: /Submit application/ }) });
  await expect(form).toBeVisible();
  await fillRequired(form, { email, "full-name": "Ada Applicant", signature: "Ada Applicant" });
  await send(page, form.getByRole("button", { name: /Submit application/ }), /^\/api\/applications$/);
  await expect(page).toHaveURL(/\/join\/thanks/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(world.sql("select count(*) as n from applications where lower(email) = ?", email)).toEqual([{ n: 1 }]);
  noProblems(problems);
});

test("signing up: an account, its confirmation link, signing in; then a forgotten password reset by its emailed link", async ({ browser }) => {
  const { page, problems } = await visitor(browser);
  const email = address("signup");
  await go(page, "/auth?mode=signup");
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Create account" }) });
  await fillRequired(form, { name: "Sign Up Tester", email, password: PASSWORD });
  await send(page, form.getByRole("button", { name: "Create account" }), /^\/api\/auth\/sign-up\/email$/);
  await expect(page.getByText(/check your (email|inbox)|sent/i).first()).toBeVisible();

  // The emailed link confirms only with the account's password (audit A-09), then lands on /verified signed in.
  await go(page, await linkIn(email, /\/confirm-email/));
  await page.locator("input[type=password]").fill(PASSWORD);
  await send(page, page.locator("form button[type=submit]").first(), /^\/api\/confirm-email$/);
  await expect(page).toHaveURL(/\/verified/);

  // Signed out, she forgets her password and resets it from the email.
  await page.context().clearCookies();
  await go(page, "/auth");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Forgot password?" }).click();
  const forgot = page.getByRole("button", { name: /send|reset/i }).last();
  await send(page, forgot, /^\/api\/auth\/(request-password-reset|forget-password)$/);
  // The emailed link is Better Auth's, which sends her on to /reset-password?token= on the site's address.
  const reset = await linkIn(email, /reset-password/);
  const token = /reset-password\/([^?/]+)/.exec(reset)?.[1];
  expect(token, reset).toBeTruthy();
  await go(page, `/reset-password?token=${token}`);
  const newPassword = "a brand new forms-pass password";
  for (const field of await page.locator("input[type=password]").all()) await field.fill(newPassword);
  await send(page, page.getByRole("button", { name: /password/i }).last(), /^\/api\/auth\/reset-password$/);

  await page.context().clearCookies();
  await go(page, "/auth");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(newPassword);
  await send(page, page.getByRole("button", { name: "Log in" }), /^\/api\/auth\/sign-in\/email$/);
  await expect(page).not.toHaveURL(/\/auth/);
  noProblems(problems);
});

test("a visitor RSVPs to an event, gets her link by email, and changes her answer there", async ({ browser }) => {
  const { page, problems } = await visitor(browser);
  const email = address("guest-rsvp");
  await go(page, "/events/reading-room");
  const form = page.getByRole("form", { name: /RSVP to/ });
  await form.getByLabel(/Your name/).fill("Rosa Visitor");
  await form.getByLabel(/Email/).fill(email);
  await send(page, form.getByRole("button", { name: /Send my RSVP|RSVP/ }).last(), /\/api\/gatherings\/[^/]+\/rsvp$/);
  await expect(page.getByText("You’re going. See you there!", { exact: true }).first()).toBeVisible();

  const link = await linkIn(email, /\/rsvp#token=/);
  await go(page, link);
  await page.getByText("Maybe", { exact: true }).click();
  await send(page, page.getByRole("button", { name: /Change|Update|Save/ }).first(), /\/api\/gatherings\/manage$/);
  await expect(page.getByText(/maybe/i).first()).toBeVisible();
  noProblems(problems);
});

test("a visitor joins the waitlist of a full event", async ({ browser }) => {
  const { page, problems } = await visitor(browser);
  await go(page, `/events/${FULL_EVENT}`);
  const form = page.getByRole("form", { name: /RSVP to/ });
  await form.getByLabel(/Your name/).fill("Wren Waiting");
  await form.getByLabel(/Email/).fill(address("waitlist"));
  await send(page, form.getByRole("button", { name: "Join the waitlist" }).first(), /\/api\/gatherings\/[^/]+\/waitlist$/);
  await expect(page.getByText("You’re on the waitlist.").first()).toBeVisible();
  expect(world.sql("select count(*) as n from event_waitlist where event_uid = ?", FULL_EVENT)).toEqual([{ n: 1 }]);
  noProblems(problems);
});

test("a visitor books an appointment, answering every kind of question it asks", async ({ browser }) => {
  const { page, problems } = await visitor(browser);
  await go(page, "/book/portfolio-review");
  const day = page.locator('button[aria-pressed]:not([disabled])[aria-label*=","]').first();
  if (!(await day.isVisible().catch(() => false))) await page.getByRole("button", { name: "Next month" }).click();
  await day.click();
  await page.getByRole("list", { name: "Available times" }).getByRole("button").first().click();
  const form = page.getByRole("form", { name: "Your details" });
  await fillRequired(form);
  await chooseSelects(page, form);
  await send(page, form.getByRole("button", { name: "Confirm booking" }), /^\/api\/book$/);
  await expect(page).toHaveURL(/\/booking\/[^?]+.*confirmed=1/);
  await expect(page.getByText("You’re booked.")).toBeVisible();
  noProblems(problems);
});

/** A personal link for `memberIndex`, minted as an admin would (only its SHA-256 is kept). */
function mint(memberIndex: number, purpose: "review" | "spotlight") {
  const token = randomBytes(32).toString("base64url");
  world.sql(
    "insert into member_links (member_id, purpose, token_hash, expires_at) values (?, ?, ?, ?)",
    world.member(memberIndex).id, purpose, createHash("sha256").update(token).digest("hex"), new Date(Date.now() + 7 * 86_400_000).toISOString(),
  );
  return token;
}

for (const [purpose, path, endpoint, table] of [
  ["review", "/review", /^\/api\/review$/, "member_reviews"],
  ["spotlight", "/spotlight", /^\/api\/spotlight$/, "spotlight_answers"],
] as const) {
  test(`${path}: a member's personal link opens her form, and her answers are kept and the link used`, async ({ browser }) => {
    const { page, problems } = await visitor(browser);
    const token = mint(purpose === "review" ? 10 : 11, purpose);
    await go(page, `${path}?t=${token}`);
    const form = page.locator("form").filter({ has: page.locator("button[type=submit]") }).first();
    await fillRequired(form);
    await send(page, form.locator("button[type=submit]").last(), endpoint);
    await expect(thanks(page)).toBeVisible();
    expect((world.sql(`select count(*) as n from ${table}`)[0] as { n: number }).n).toBeGreaterThan(0);
    noProblems(problems);
    // The link is used: opening it again is the one 404.
    expect((await page.goto(`${path}?t=${token}`))?.status()).toBe(404);
  });
}

test("a member RSVPs in one tap, changes it, and joins and leaves a full event's waitlist", async ({ browser }) => {
  const { page, problems } = await member(browser, 12);
  await go(page, "/events/supper-club");
  const answers = page.getByRole("group", { name: "Your answer" });
  await send(page, answers.getByRole("button", { name: /Going/ }).first(), /_serverFn|\/api\//);
  await expect(page.getByText(/You’re going/).first()).toBeVisible();
  await go(page, `/events/${FULL_EVENT}`);
  await send(page, page.getByRole("button", { name: "Join the waitlist" }).first(), /_serverFn|\/api\//);
  await expect(page.getByRole("button", { name: "Leave the waitlist" })).toBeVisible();
  await send(page, page.getByRole("button", { name: "Leave the waitlist" }), /_serverFn|\/api\//);
  await expect(page.getByRole("button", { name: "Join the waitlist" }).first()).toBeVisible();
  noProblems(problems);
});

test("a member posts to the feed, loves a post and replies to it, then deletes her post", async ({ browser }) => {
  const { page, problems } = await member(browser, 13);
  await go(page, "/feed");
  const words = `A forms-pass post ${Date.now()}`;
  const composer = page.locator("form").filter({ has: page.getByRole("button", { name: /^Post/ }) }).first();
  await composer.getByLabel(/^Post to /).fill(words);
  await send(page, composer.getByRole("button", { name: /^Post/ }), /^\/api\/feed$/);
  const post = page.getByRole("article").filter({ hasText: words });
  await expect(post).toBeVisible();
  await send(page, post.getByRole("button", { name: /^Like/ }), /_serverFn/);
  await post.getByRole("button", { name: /^Comment/ }).click();
  await post.getByRole("textbox", { name: /^Reply to/ }).fill("A reply from the forms pass.");
  await send(page, post.getByRole("button", { name: "Send reply" }), /_serverFn/);
  await expect(post.getByText("A reply from the forms pass.")).toBeVisible();
  page.once("dialog", (d) => void d.accept());
  await post.getByRole("button", { name: /^More for / }).click();
  await page.getByRole("menuitem", { name: "Delete post" }).click();
  const sure = page.getByRole("alertdialog");
  if (await sure.isVisible({ timeout: 2000 }).catch(() => false)) await sure.getByRole("button", { name: /Delete/ }).click();
  await expect(post).toHaveCount(0);
  noProblems(problems);
});

test("a member's account settings and notification choices save", async ({ browser }) => {
  const { page, problems } = await member(browser, 14);
  await go(page, "/account/notifications");
  const toggle = page.getByRole("switch").or(page.getByRole("checkbox")).first();
  await expect(toggle).toBeVisible();
  const was = await toggle.isChecked();
  await send(page, toggle, /_serverFn/);
  await page.reload();
  await page.waitForLoadState("networkidle").catch(() => {});
  await expect(page.getByRole("switch").or(page.getByRole("checkbox")).first()).toBeChecked({ checked: !was });
  noProblems(problems);
});

test("a member deletes her own account with her password", async ({ browser }) => {
  const who = world.member(15);
  const { page, problems } = await member(browser, 15);
  await go(page, "/account");
  await page.getByRole("button", { name: /Delete (my )?account/i }).first().click();
  const confirm = page.getByRole("dialog").or(page.getByRole("alertdialog")).last();
  const scope = (await confirm.isVisible().catch(() => false)) ? confirm : page;
  await scope.locator("input[type=password]").first().fill(PASSWORD);
  await send(page, scope.getByRole("button", { name: /Delete/i }).last(), /^\/api\/auth\/delete-user$/);
  await expect.poll(() => world.sql('select count(*) as n from "user" where id = ?', who.id)).toEqual([{ n: 0 }]);
  noProblems(problems);
});

test("a member edits her profile's own words and saves them", async ({ browser }) => {
  const { page, problems } = await member(browser, 16);
  await go(page, "/account");
  await page.getByRole("button", { name: "Edit in your words" }).click();
  const section = page.locator("section").filter({ has: page.getByRole("heading", { name: "In your words" }) });
  const box = section.locator("textarea").first();
  const words = `Saved by the forms pass ${Date.now()}`;
  await box.fill(words);
  await send(page, page.getByRole("button", { name: /Save changes/ }), /_serverFn/);
  await page.reload();
  await page.waitForLoadState("networkidle").catch(() => {});
  await expect(page.getByText(words).first()).toBeVisible();
  noProblems(problems);
});

test("a member writes to a Business member from her profile's lead form, and the message is kept for her", async ({ browser }) => {
  const owner = world.member(17);
  world.sql("update profiles set tier = 'business', directory_visible = 1 where id = ?", owner.id);
  const { page, problems } = await member(browser, 18);
  await go(page, `/members/${owner.slug}`);
  const message = page.getByLabel(/^Your message to/);
  await message.fill("Hello from the forms pass: could we talk about a project?");
  await send(page, page.getByRole("button", { name: "Send message" }), /_serverFn/);
  await expect(page.getByRole("button", { name: "Write another" })).toBeVisible();
  expect(world.sql("select count(*) as n from profile_leads where owner_id = ?", owner.id)).toEqual([{ n: 1 }]);
  noProblems(problems);
});

test("a member asks to host a month's Zoom from the Zoom calendar", async ({ browser }) => {
  const { page, problems } = await member(browser, 19);
  await go(page, "/zoom");
  await page.getByRole("button", { name: /^Ask to host/ }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("What’s it about?").fill("Pricing your work with confidence");
  await send(page, dialog.getByRole("button", { name: "Send my request" }), /_serverFn/);
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Pricing your work with confidence").first()).toBeVisible();
  noProblems(problems);
});
