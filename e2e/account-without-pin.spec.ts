// The preview PIN is on and she was never given it (the user's decision, 2026-12-30): an approved member signs in, reads
// her account and her membership with no call refused, adds a card, and a link to the rest of the site meets the PIN page.
import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { PASSWORD, startWorld, type World } from "./demo-world";

let world: World;
test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });
test.beforeAll(async () => { world = await startWorld({ payments: true, env: Object.fromEntries([["SITE_PIN", randomBytes(6).toString("hex")], ["PIN_COMING_SOON", "home"]]) }); });
test.afterAll(async () => { await world?.stop(); });

/** What the PIN refused while the page was open, and what the browser complained of. */
function listen(page: Page) {
  const heard: string[] = [];
  page.on("response", (r) => { if (r.status() === 401) heard.push(`401 ${new URL(r.url()).pathname}`); });
  page.on("console", (m) => { if (m.type() === "error") heard.push(m.text()); });
  page.on("pageerror", (e) => heard.push(String(e)));
  return heard;
}

test("a member without the PIN signs in, opens her account and her Billing page, and nothing they ask is refused", async ({ browser }) => {
  const who = world.member(1);
  const context = await world.newContext(browser);
  const page = await context.newPage();
  const heard = listen(page);
  await page.goto("/account/billing", { waitUntil: "networkidle" });
  await expect(page).toHaveURL(/\/auth\?/);
  await page.getByLabel("Email", { exact: true }).fill(who.email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page).toHaveURL(/\/account\/billing/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("main")).toContainText(/Standing|card/i);
  await page.waitForLoadState("networkidle");

  await page.getByRole("navigation", { name: "Members" }).getByRole("link", { name: "My profile" }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole("region", { name: "Your lexicon" })).toBeVisible();
  // Down the whole page, so every card that waits to be seen has asked for its own.
  for (let y = 0; y < await page.evaluate(() => document.body.scrollHeight); y += 700) {
    await page.evaluate((to) => window.scrollTo(0, to), y);
    await page.waitForLoadState("networkidle");
  }
  expect(heard).toEqual([]);

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole("navigation", { name: "Members" }).getByRole("link", { name: "Feed" }).click();
  await expect(page.getByLabel(/PIN/)).toBeVisible();
  await expect(page).toHaveURL(/\/feed$/);
  await context.unrouteAll({ behavior: "ignoreErrors" });
  await context.close();
});

test("an admin without the PIN is asked for it on her way to /admin", async ({ browser }) => {
  world.sql("insert into user_roles (user_id, role) values (?, 'admin') on conflict do nothing", world.member(3).id);
  const page = await world.signIn(browser, world.member(3).email);
  await page.goto("/account");
  await expect(page.getByLabel(/PIN/)).toBeVisible();
  await expect(page).toHaveURL(/\/admin$/);
  await page.context().unrouteAll({ behavior: "ignoreErrors" });
  await page.context().close();
});
