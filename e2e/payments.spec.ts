// The payment chain in a browser (SYE-98), on the built server with payments on against the stand-in Stripe
// (e2e/demo-world.ts with `payments`, e2e/fake-stripe.ts): an application with step 5's card, the admin's approval and
// the first payment, the billing page's price and dates, the founding free year, upgrades, cancel
// and keep, a failed renewal and its recovery, the admin's payment actions, tickets bought, seated and refunded when the
// event is cancelled, and a start held until she confirms a changed price. Stripe's own pages are the stand-in's
// one-button pages. Each test waits on what a page says or on the database, never on time.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { startWorld, type Member, type World } from "./demo-world";

let world: World;
let admin: Page;
const pages: Page[] = [];
test.describe.configure({ mode: "serial", timeout: 300_000 });
test.use({ viewport: { width: 1280, height: 900 } });
test.beforeAll(async ({ browser }) => {
  world = await startWorld({ payments: true });
  world.sql("insert into user_roles (user_id, role) values (?, 'admin') on conflict do nothing", world.member(3).id);
  admin = await world.signIn(browser, world.member(3).email);
  pages.push(admin);
});
test.afterEach(async () => { await admin?.setViewportSize({ width: 1280, height: 900 }); });
test.afterAll(async () => {
  for (const page of pages) {
    await page.context().unrouteAll({ behavior: "ignoreErrors" });
    await page.context().close();
  }
  await world?.stop();
});

const stripe = () => world.stripe!;
const go = async (page: Page, path: string) => {
  const answer = await page.goto(path, { waitUntil: "networkidle" });
  expect(answer?.status(), path).toBe(200);
};
const signIn = async (browser: Browser, who: Member) => {
  const page = await world.signIn(browser, who.email);
  pages.push(page);
  return page;
};
const confirm = async (page: Page, action: string, says?: string) => {
  const dialog = page.getByRole("alertdialog");
  if (says) await expect(dialog).toContainText(says);
  await dialog.getByRole("button", { name: action, exact: true }).click();
  await expect(dialog).toBeHidden();
};
const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });
const JAN_2028 = Date.UTC(2028, 0, 1, 5);

/** Her Stripe subscription, once the approval's start has made it. */
async function subscriptionOf(who: Member): Promise<string> {
  let id = "";
  await expect.poll(() => {
    const row = world.sql("select stripe_subscription_id as id from subscriptions where user_id = ? and stripe_subscription_id is not null order by id desc limit 1", who.id)[0] as { id: string } | undefined;
    id = row?.id ?? "";
    return id;
  }, { timeout: 45_000 }).not.toBe("");
  return id;
}
/** The billing page, read afresh until `expected` shows in its row (the webhook and the sync run in the background). */
async function billing(page: Page, row: "Standing" | "Tier" | "Price" | "Next charge", expected: string | RegExp) {
  await expect(async () => {
    await go(page, "/account/billing");
    await expect(page.locator(".air-mrow").filter({ has: page.locator("dt", { hasText: row }) }).locator("dd")).toHaveText(expected, { timeout: 2000 });
  }).toPass({ timeout: 45_000 });
}
const card = (sub: string) => stripe().objects.get(String(stripe().objects.get(sub)!.default_payment_method))!;

/** Ticks a box or radio by its own click event: the inputs sit under their styled labels (and the form's sticky progress bar). */
const tick = async (box: import("@playwright/test").Locator) => {
  await box.dispatchEvent("click");
  await expect(box).toBeChecked();
};

/** Fills every required answer of the application form with plain test answers, as she would. */
async function fillApplication(page: Page, who: Member) {
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Submit application" }) });
  await expect(form).toBeVisible();
  const value: Record<string, string> = { "full-name": who.name, signature: who.name, email: who.email, phone: "718 555 0100", neighborhood: "Astoria", role: "Ceramicist" };
  for (const field of await form.locator("input[required]:not([type=checkbox]):not([type=radio]), textarea[required]").all()) {
    const name = (await field.getAttribute("name")) ?? "";
    if ((await field.getAttribute("type")) === "date") {
      if (!(await field.inputValue())) await field.fill(new Date().toISOString().slice(0, 10));
      continue;
    }
    if (!(await field.inputValue())) await field.fill(value[name] ?? "A test answer");
  }
  for (const group of ["connection", "industry", "community-goals", "member-support"]) await tick(form.locator(`input[name="${group}"]:not([value="Other"])`).first());
  for (const box of await form.locator('input[name="guidelines"], input[name="final-confirmation"]').all()) await tick(box);
}

/** A pending member applies for `plan` signed in, then saves her card on step 5, which quotes `price` (yearly only). */
async function applyAndSaveCard(page: Page, who: Member, plan: "member" | "business", price?: string) {
  world.sql("delete from applications where user_id = ? or email = ?", who.id, who.email);
  await go(page, `/join?area=queens&plan=${plan}`);
  await fillApplication(page, who);
  await page.getByRole("button", { name: "Submit application" }).click();
  await page.waitForURL((u) => u.pathname === "/join/pay");
  await expect(page.getByRole("heading", { name: "Save your card." })).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0); // yearly only: nothing to choose
  if (price) await expect(page.getByText(`Your price: ${price}, paid yearly.`, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save my card on Stripe" }).click();
  await page.waitForURL((u) => u.pathname.startsWith("/checkout/"));
  await page.getByRole("button", { name: "Save card" }).click();
  await page.waitForURL((u) => u.pathname === "/join/thanks");
  await expect(page.getByRole("status").filter({ hasText: "Your card is saved." })).toBeVisible({ timeout: 45_000 });
}
/** The admin approves her newest application. */
async function approve(who: Member) {
  await go(admin, "/admin/applications");
  const article = admin.getByRole("region", { name: "Applications" }).getByRole("article", { name: who.name }).first();
  await article.getByRole("button", { name: `Approve ${who.name}` }).click();
  await confirm(admin, "Approve");
  await expect(article.getByText("Approved", { exact: true })).toBeVisible();
}

let member: { who: Member; page: Page; sub: string };

test("1. an applicant picks Member, saves her card at application, is approved, pays, and sees her plan", async ({ browser }) => {
  const who = world.member(92);
  const page = await signIn(browser, who);
  await applyAndSaveCard(page, who, "member", "$85 a year");
  await approve(who);
  const sub = await subscriptionOf(who);
  await billing(page, "Standing", "Your membership is active.");
  await billing(page, "Price", "$85 a year");
  await expect(page.locator(".air-mrow").filter({ hasText: "Tier" }).locator("dd")).toHaveText("Member");

  // Paid on approval, with no free time before it (owner's decision, 2026-12-23).
  const paid = [...stripe().objects.values()].filter((o) => o.object === "invoice" && o.subscription === sub && o.status === "paid" && o.amount_paid === 8500);
  expect(paid).toHaveLength(1);
  await billing(page, "Next charge", day(Number(stripe().objects.get(sub)!.current_period_end) * 1000));
  member = { who, page, sub };
});

let yearly: { who: Member; page: Page; sub: string };
let founder: { who: Member; page: Page; sub: string };

test("2. the founding free year at the Business list price, and no first-year coupon, as plans.ts sets them", async ({ browser }) => {
  const f = world.member(93);
  world.sql("update profiles set founding_cohort = 'nb50' where id = ?", f.id);
  const fPage = await signIn(browser, f);
  await applyAndSaveCard(fPage, f, "business", `Free until ${day(JAN_2028)}, then $145 a year`);
  await approve(f);
  const fSub = await subscriptionOf(f);
  await billing(fPage, "Price", `Free until ${day(JAN_2028)}, then $145 a year`);
  await billing(fPage, "Standing", `Your membership is active. Your first payment is on ${day(JAN_2028)}.`);
  await billing(fPage, "Next charge", day(JAN_2028));
  await expect(fPage.locator(".air-mrow").filter({ hasText: "Tier" }).locator("dd")).toHaveText("Business");
  founder = { who: f, page: fPage, sub: fSub };

  const c = world.member(94);
  world.sql("update profiles set founding_cohort = 'registered_2026' where id = ?", c.id);
  const cPage = await signIn(browser, c);
  await applyAndSaveCard(cPage, c, "member", "$85 a year");
  await approve(c);
  const cSub = await subscriptionOf(c);
  await billing(cPage, "Price", "$85 a year");
  expect(stripe().objects.get(cSub)!.discount ?? null).toBeNull();
  await billing(cPage, "Standing", "Your membership is active.");
  expect([...stripe().objects.values()].filter((o) => o.object === "invoice" && o.subscription === cSub && o.status === "paid").map((o) => o.amount_paid)).toEqual([8500]);
  yearly = { who: c, page: cPage, sub: cSub };
});

test("4. cancel, keep, cancel again and keep, ending at the end of what she has paid for", async () => {
  const { page } = member;
  await go(page, "/account/billing");
  await expect(page.getByText(/^If you cancel, your membership ends on .+, the end of what you’ve paid for\.$/)).toBeVisible();
  const cancel = async () => {
    await page.getByRole("button", { name: "Cancel membership" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Nothing more is charged.");
    const ends = (await dialog.textContent())!.match(/End your membership on (.+?)\?/)![1];
    await confirm(page, "End membership");
    await billing(page, "Standing", `Your membership ends on ${ends}.`);
    expect(Number(stripe().objects.get(member.sub)!.cancel_at) * 1000).toBeGreaterThan(Date.now());
  };
  const keep = async () => {
    await page.getByRole("button", { name: "Keep my membership" }).click();
    await billing(page, "Standing", "Your membership is active.");
    expect(stripe().objects.get(member.sub)!.cancel_at).toBeNull();
  };
  await cancel();
  await keep();
  await cancel();
  await keep();
  expect(world.sql("select count(*) as n from outbox where topic like 'billing-cancel:%' and recipient = ?", member.who.email)).toEqual([{ n: 2 }]);
});

test("3. upgrade to Business: a card that pays; a card that fails, then pays on the retry", async ({ browser }) => {
  const upgrade = async (page: Page) => {
    await go(page, "/account/billing");
    await page.getByRole("button", { name: /^Move to Business, / }).click();
    await confirm(page, "Move to Business", "The difference for the rest of this period is charged now, and isn’t refunded.");
  };
  await upgrade(member.page);
  await billing(member.page, "Tier", "Business");
  await billing(member.page, "Price", "$145 a year");

  const d = world.member(95);
  const page = await signIn(browser, d);
  await applyAndSaveCard(page, d, "member");
  await approve(d);
  const sub = await subscriptionOf(d);
  await billing(page, "Standing", "Your membership is active.");
  card(sub).declined = true;
  await upgrade(page);
  await expect(page.getByRole("alert")).toContainText("Your card couldn’t be charged for the move to Business, so you stay on Member for now.");
  await billing(page, "Tier", "Member");
  card(sub).declined = false;
  await upgrade(page);
  await billing(page, "Tier", "Business");
  await billing(page, "Price", "$145 a year");
  const moves = [...stripe().objects.values()].filter((o) => o.object === "invoice" && o.subscription === sub && o.amount_due === 6000);
  expect(moves.map((i) => i.status)).toEqual(["void", "paid"]);
});

test("5. a failed renewal: the overdue state and its email, then the retry that recovers it", async () => {
  const { page, sub, who } = member;
  card(sub).declined = true;
  stripe().bill(sub);
  await billing(page, "Standing", "Your last payment didn’t go through. Stripe will try again; update your card to keep your membership.");
  await expect(page.locator(".air-mrow").filter({ hasText: "Tier" }).locator("dd")).toHaveText("Business");
  await expect(page.getByText(/^If you cancel, your membership ends on .+, the end of this billing period; your last payment is still due, and if it never goes through your membership ends sooner\.$/)).toBeVisible();
  await expect.poll(() => world.sql("select subject from outbox where topic like 'payment:%' and recipient = ?", who.email), { timeout: 30_000 })
    .toEqual([{ subject: "Your membership payment didn’t go through" }]);
  card(sub).declined = false;
  stripe().retry(sub);
  await billing(page, "Standing", "Your membership is active.");
});

test("6. the admin's payment actions: a refund, a Code of Conduct cancel, a Business month; each on Admin activity", async () => {
  const details = async (who: Member) => {
    // All members is a table only where the card has its room (a wide window); narrower, it stacks its rows.
    await admin.setViewportSize({ width: 1440, height: 900 });
    await go(admin, "/admin/members");
    await admin.getByRole("searchbox", { name: "Search all members" }).fill(who.name);
    const row = admin.getByRole("table", { name: "Every member profile" }).getByRole("rowgroup").filter({ has: admin.getByRole("rowheader", { name: who.name, exact: true }) });
    await expect(row).toHaveCount(1);
    await row.getByText("Details", { exact: true }).click();
    return row.getByRole("region", { name: `Payments for ${who.name}` });
  };
  const refund = await details(yearly.who);
  await refund.getByRole("button", { name: /^Refund \$85 · until / }).click();
  await confirm(admin, "Refund", "Her yearly payment is refunded in full");
  await expect.poll(() => stripe().objects.get(yearly.sub)!.status, { timeout: 45_000 }).toBe("canceled");
  expect([...stripe().objects.values()].filter((o) => o.object === "refund").map((o) => o.amount)).toContain(8500);
  await billing(yearly.page, "Tier", "Guest");

  const conduct = await details(founder.who);
  await conduct.getByRole("button", { name: "Cancel now (Code of Conduct)" }).click();
  await confirm(admin, "Cancel now");
  await expect.poll(() => stripe().objects.get(founder.sub)!.status, { timeout: 45_000 }).toBe("canceled");

  const t = world.member(10);
  const trial = await details(t);
  await trial.getByRole("button", { name: "Give a free month of Business" }).click();
  await confirm(admin, "Give the month");
  await expect(trial.getByText(/^Business trial month until /)).toBeVisible();
  // Someone with a billing page reads there that the month is free, and its last day.
  const month = await details(yearly.who);
  await month.getByRole("button", { name: "Give a free month of Business" }).click();
  await confirm(admin, "Give the month");
  await expect(month.getByText(/^Business trial month until /)).toBeVisible();
  await billing(yearly.page, "Tier", /^Business, free until [A-Z][a-z]+ \d{1,2}, \d{4}$/);

  await go(admin, "/admin/activity");
  const list = admin.getByRole("region", { name: "Admin activity" });
  const esc = (s: string) => s.replace(/[()]/g, "\\$&");
  for (const line of [
    new RegExp(`approved ${esc(member.who.name)}`),
    new RegExp(`refunded ${esc(yearly.who.name)}’s yearly payment of \\$85 and ended her subscription`),
    new RegExp(`cancelled ${esc(founder.who.name)}’s subscription now for breaking the Code of Conduct, with no refund`),
    new RegExp(`gave ${esc(t.name)} a free month of Business, until `),
  ]) await expect(list.getByText(line).first()).toBeVisible();
});

test("7. a member and a visitor buy tickets, come back seated, and both are refunded when the event is cancelled", async ({ browser }) => {
  await go(admin, "/admin/events/new");
  const form = admin.getByRole("form", { name: "New event" });
  await form.getByRole("textbox", { name: "Title", exact: true }).fill("Ticketed supper");
  await form.getByRole("textbox", { name: "Starts", exact: true }).fill("2030-04-01T19:00");
  await form.getByRole("textbox", { name: "Ends", exact: true }).fill("2030-04-01T21:00");
  await form.getByRole("textbox", { name: "Address", exact: true }).fill("12 Main St, Astoria");
  const choose = async (name: string, option: string) => {
    const field = form.getByRole("combobox", { name });
    await field.click();
    await admin.getByRole("option", { name: option, exact: true }).click();
    await expect(field).toContainText(option);
  };
  await choose("Who can see it", "Public");
  await choose("Who it’s for", "Ticketed");
  await form.getByRole("textbox", { name: "Member price" }).fill("$15");
  await form.getByRole("textbox", { name: "Guest price" }).fill("$30");
  await form.getByRole("switch", { name: /Sell tickets online/ }).click();
  await expect(form.getByRole("switch", { name: /Sell tickets online/ })).toBeChecked();
  await form.getByRole("button", { name: "Create and publish" }).click();
  await admin.waitForURL((u) => /^\/admin\/events\/(?!new$)[^/]+$/.test(u.pathname));

  const buyer = await signIn(browser, world.member(5));
  await go(buyer, "/events/ticketed-supper");
  await buyer.getByRole("button", { name: "Get tickets" }).click();
  await buyer.waitForURL((u) => u.pathname.startsWith("/checkout/"));
  await buyer.getByRole("button", { name: "Pay" }).click();
  await buyer.waitForURL((u) => u.pathname === "/events/ticketed-supper" && u.searchParams.has("ticket"));
  await expect(buyer.getByRole("status").filter({ hasText: "You’re going. Your ticket is in your email." })).toBeVisible({ timeout: 60_000 });
  // Back on the event later: her ticket, never the sale again.
  await go(buyer, "/events/ticketed-supper");
  await expect(buyer.getByText("Your ticket is paid for.")).toBeVisible();
  await expect(buyer.getByRole("button", { name: "Get tickets" })).toHaveCount(0);

  const context = await world.newContext(browser);
  const visitor = await context.newPage();
  pages.push(visitor);
  await go(visitor, "/events/ticketed-supper");
  const ticket = visitor.getByRole("form", { name: "Get tickets to Ticketed supper" });
  await ticket.getByRole("textbox", { name: /Name/ }).fill("Vera Visitor");
  await ticket.getByRole("textbox", { name: /Email/ }).fill("vera@example.test");
  await ticket.getByRole("button", { name: /^Get a ticket, / }).click();
  await visitor.waitForURL((u) => u.pathname.startsWith("/checkout/"));
  await visitor.getByRole("button", { name: "Pay" }).click();
  await visitor.waitForURL((u) => u.pathname === "/events/ticketed-supper" && u.searchParams.has("ticket"));
  await expect(visitor.getByRole("status").filter({ hasText: "You’re going. Your ticket is in your email." })).toBeVisible({ timeout: 60_000 });
  expect(world.sql("select kind, cents, status from event_tickets order by cents")).toEqual([
    { kind: "member", cents: 1500, status: "seated" },
    { kind: "guest", cents: 3000, status: "seated" },
  ]);

  await admin.getByRole("button", { name: "Cancel event" }).click();
  const dialog = admin.getByRole("dialog", { name: "Cancel Ticketed supper?" });
  await expect(dialog).toContainText("Every ticket paid online is refunded in full, and its email says so.");
  await dialog.getByRole("button", { name: "Cancel and email" }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => world.sql("select status from event_tickets order by cents"), { timeout: 60_000 }).toEqual([{ status: "refunded" }, { status: "refunded" }]);
  expect([...stripe().objects.values()].filter((o) => o.object === "refund").map((o) => o.amount)).toEqual(expect.arrayContaining([1500, 3000]));
  // The address Stripe sent the visitor back to tells the refund, whoever made it.
  await visitor.reload();
  await expect(visitor.getByText("Your ticket was refunded in full, so you don’t have a seat. Our email says why.")).toBeVisible();
});

test("8. a founder whose cohort is cleared before approval pays nothing until she confirms the new price, then starts at it", async ({ browser }) => {
  const f = world.member(96);
  world.sql("update profiles set founding_cohort = 'nb50' where id = ?", f.id);
  const page = await signIn(browser, f);
  await applyAndSaveCard(page, f, "business", `Free until ${day(JAN_2028)}, then $145 a year`);
  world.sql("update profiles set founding_cohort = null where id = ?", f.id);
  await approve(f);
  const sentence = `Your price has changed since you saved your card: it was free until ${day(JAN_2028)}, then $145 a year, and it is now $145 a year.`;
  await expect.poll(() => world.sql("select body from outbox where topic like 'reconfirm:%' and recipient = ?", f.email).length, { timeout: 30_000 }).toBe(1);
  const [mail] = world.sql("select body from outbox where topic like 'reconfirm:%' and recipient = ?", f.email) as { body: string }[];
  expect(mail!.body).toContain(sentence);
  expect(world.sql("select count(*) as n from subscriptions where user_id = ?", f.id)).toEqual([{ n: 0 }]);
  await go(admin, "/admin/applications");
  await expect(admin.getByRole("region", { name: "Applications" }).getByRole("article", { name: f.name }).first())
    .toContainText("Card saved, waiting for her to confirm her new price");

  await go(page, "/account/billing");
  await expect(page.getByText("Your price has changed since you saved your card. Nothing is charged until you confirm it.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Confirm your new price" })).toBeVisible();

  const link = new URL(/https?:\/\/\S+\/join\/pay\?t=\S+/.exec(mail!.body)![0]);
  await go(page, link.pathname + link.search);
  await expect(page.getByText(sentence)).toBeVisible();
  await expect(page.getByText("If you’re already a member, your plan starts when you save your card.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Do this later: back to your billing page" })).toBeVisible();
  await page.getByRole("button", { name: "Save my card on Stripe" }).click();
  await page.waitForURL((u) => u.pathname.startsWith("/checkout/"));
  await page.getByRole("button", { name: "Save card" }).click();
  await page.waitForURL((u) => u.pathname === "/join/thanks");
  // She is a member already: nothing here waits on an approval.
  await expect(page.getByRole("heading", { level: 1, name: "Your card is saved." })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText("Your billing page shows your plan and when you’re first charged.")).toBeVisible();
  await expect(page.getByRole("link", { name: "See your billing" })).toBeVisible();
  const sub = await subscriptionOf(f);
  expect((stripe().objects.get(sub)!.items as { data: { price: { lookup_key: string } }[] }).data[0]!.price.lookup_key).toBe("business_yearly");
  await billing(page, "Price", "$145 a year");
});
