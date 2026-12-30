// Private messages end to end (docs/agents/messages.md): the built site, the real messages service on a scratch Postgres
// (PGlite, messages/test/service.ts), and two members in two browsers. Each step waits on what a page or a database
// says. The server runs outside production, the one way it takes a service on plain http.
import { createServer, type AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { APP_ORIGIN } from "../test-built/harness";
import { startService, type Started } from "../messages/test/service.ts";
import { PASSWORD, startWorld, type Member, type World } from "./demo-world";

const KEY = "an-e2e-key-shared-by-the-two-of-them-0123456789";
let world: World;
let service: Started;
let ana: Page, bea: Page;
let a: Member, b: Member;
const broken: string[] = [];

const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = createServer().once("error", reject).listen(0, "127.0.0.1", () => {
    const { port } = probe.address() as AddressInfo;
    probe.close(() => resolve(port));
  });
});

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => {
  const port = await freePort();
  world = await startWorld({ env: { NODE_ENV: "development", MESSAGES_URL: `http://127.0.0.1:${port}`, [["MESSAGES", "SECRET"].join("_")]: KEY } });
  service = await startService({ port, secret: KEY, allowedOrigins: [world.server.origin] });
  [a, b] = [world.member(0), world.member(1)];
  for (const m of [a, b]) world.sql("update profiles set tier = 'member', status = 'approved', directory_visible = 1, neighborhood = 'Greenpoint' where id = ?", m.id);
  [ana, bea] = [await world.signIn(browser, a.email), await world.signIn(browser, b.email)];
  for (const [who, page] of [["a", ana], ["b", bea]] as const) {
    page.on("pageerror", (e) => broken.push(`${who}: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) broken.push(`${who}: ${m.text()}`); });
  }
});
test.afterAll(async () => {
  for (const page of [ana, bea]) {
    await page?.context().unrouteAll({ behavior: "ignoreErrors" });
    await page?.context().close();
  }
  await service?.stop();
  await world?.stop();
});

const rows = async (sql: string, ...params: unknown[]) => {
  const { pool, end } = service.backing.instance();
  try { return (await pool.query(sql, params)).rows as Record<string, unknown>[]; } finally { await end(); }
};
const log = (page: Page) => page.getByRole("log");
const box = (page: Page) => page.getByRole("textbox", { name: /^Message to / });
const write = async (page: Page, words: string) => { await box(page).fill(words); await page.getByRole("button", { name: "Send", exact: true }).click(); };
const messagesLink = (page: Page) => page.getByRole("navigation", { name: "Members" }).getByRole("link", { name: /^Messages/ });

test("from a member's profile to a first message, which the other reads live and answers", async () => {
  await ana.goto(`/members/${b.slug}`, { waitUntil: "networkidle" });
  await ana.getByRole("link", { name: "Send a message" }).click();
  await expect(ana.getByRole("heading", { name: b.name })).toBeVisible();
  await expect(ana).toHaveURL(/\/messages\?c=[0-9a-f-]{36}$/);

  // The other has her list open and no conversation yet; the first message brings it, without a reload.
  await bea.goto("/messages", { waitUntil: "networkidle" });
  await expect(bea.getByText("No conversations yet")).toBeVisible();
  await write(ana, "Hello from the first browser");
  await expect(log(ana)).toContainText("Hello from the first browser");
  const row = bea.getByRole("list", { name: "Conversations" }).getByRole("button", { name: a.name });
  await expect(row).toContainText("Hello from the first browser");
  await expect(row).toContainText("1 unread message");
  await expect(messagesLink(bea)).toContainText("1 unread");
  await row.click();
  await expect(log(bea)).toContainText("Hello from the first browser");
  await expect(log(ana)).toContainText("Seen");
  await expect(messagesLink(bea)).toHaveText("Messages");

  await box(bea).pressSequentially("And ");
  await expect(ana.getByText(`${b.first} is writing…`)).toBeVisible();
  await write(bea, "And hello back\nwith <b>two</b> lines");
  await expect(log(ana)).toContainText("with <b>two</b> lines");
  expect((await rows("select count(*) as n from messages"))[0]!.n).toBe(2);
});

test("a message sent while the connection is down waits, is sent on Try again, and arrives once", async () => {
  await ana.context().setOffline(true);
  await write(ana, "Written on the train");
  await expect(log(ana)).toContainText("Not sent.");
  await ana.context().setOffline(false);
  await ana.getByRole("button", { name: "Try again" }).click();
  await expect(log(bea)).toContainText("Written on the train");
  await expect(log(ana)).not.toContainText("Not sent.");
  expect((await rows("select count(*) as n from messages where body = 'Written on the train'"))[0]!.n).toBe(1);
});

test("deleting takes a message from both, and a report reaches the team's inbox with that one message", async () => {
  await write(ana, "Said by mistake");
  await expect(log(bea)).toContainText("Said by mistake");
  const mine = ana.getByRole("listitem").filter({ hasText: "Said by mistake" }).last();
  await mine.hover();
  await mine.getByRole("button", { name: "More about your message" }).click();
  await ana.getByRole("menuitem", { name: "Delete message" }).click();
  await ana.getByRole("alertdialog").or(ana.getByRole("dialog")).getByRole("button", { name: "Delete message" }).click();
  await expect(log(bea)).toContainText("Message deleted");
  await expect(log(bea)).not.toContainText("Said by mistake");
  expect(await rows("select 1 from messages where body like '%mistake%'")).toEqual([]);

  const hers = bea.getByRole("listitem").filter({ hasText: "Written on the train" }).last();
  await hers.hover();
  await hers.getByRole("button", { name: /^More about .*message$/ }).click();
  await bea.getByRole("menuitem", { name: "Report message" }).click();
  await bea.getByRole("textbox", { name: "What happened?" }).fill("Only trying the button");
  await bea.getByRole("button", { name: "Send report" }).click();
  await expect(bea.getByText("Thank you. The team will read your report.")).toBeVisible();
  const [filed] = world.sql("select message from inbox_messages where topic = 'Reported message'") as { message: string }[];
  expect(filed!.message).toContain("Written on the train");
  expect(filed!.message).not.toContain("Hello from the first browser");
});

test("a block stops both, says nothing of itself to the blocked one, and can be taken back", async () => {
  await bea.getByRole("button", { name: `More about ${a.name}` }).click();
  await bea.getByRole("menuitem", { name: `Block ${a.first}` }).click();
  await bea.getByRole("alertdialog").or(bea.getByRole("dialog")).getByRole("button", { name: `Block ${a.first}` }).click();
  await expect(bea.getByText(`You’ve blocked ${a.name}.`, { exact: false })).toBeVisible();
  await write(ana, "Are you there?");
  await expect(ana.getByText(`You can’t write to ${b.name} right now.`, { exact: false })).toBeVisible();
  expect(await ana.locator("main").innerText()).not.toMatch(/block(ed)? you/i);
  expect(await rows("select 1 from messages where body = 'Are you there?'")).toEqual([]);
  await bea.getByRole("button", { name: `Unblock ${a.first}` }).click();
  await write(bea, "Back again");
  await expect(log(ana)).toContainText("Back again");
});

test("an unread message rings the other's bell once, with who wrote and none of the words", async () => {
  await bea.goto("/feed", { waitUntil: "networkidle" });
  await ana.reload({ waitUntil: "networkidle" });
  await write(ana, "Something only for her");
  await expect(log(ana)).toContainText("Something only for her");
  // Two minutes unread, without waiting them out; the site's worker looks once a minute.
  await expect.poll(async () => (await rows("select 1 from messages where body = 'Something only for her'")).length).toBe(1);
  await rows("update messages set created_at = created_at - interval '3 minutes' where body = 'Something only for her'");
  const told = () => world.sql("select kind, link from notifications where kind = 'message.received' and user_id = ?", b.id) as { kind: string; link: string }[];
  await expect.poll(told, { timeout: 80_000, intervals: [1000] }).toHaveLength(1);
  expect(told()[0]!.link).toMatch(/^\/messages\?c=/);
  const mail = world.sql("select subject, body from outbox where topic like 'message:%'") as { subject: string; body: string }[];
  expect(mail.map((m) => m.subject)).toEqual([`${a.first} sent you a message`]);
  expect(JSON.stringify(mail)).not.toContain("Something only for her");
});

test("on a phone it is one pane at a time, inside the screen, with Back", async ({ browser }) => {
  const phone = await world.signIn(browser, b.email);
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto("/messages", { waitUntil: "networkidle" });
  await phone.getByRole("list", { name: "Conversations" }).getByRole("button", { name: a.name }).click();
  await expect(box(phone)).toBeInViewport();
  await expect(phone.getByRole("list", { name: "Conversations" })).toBeHidden();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await phone.getByRole("button", { name: "Back to your conversations" }).click();
  await expect(phone.getByRole("list", { name: "Conversations" })).toBeVisible();
  await expect(phone.getByRole("list", { name: "Conversations" }).getByRole("button", { name: a.name })).toBeFocused();
  await phone.context().unrouteAll({ behavior: "ignoreErrors" });
  await phone.context().close();
});

test("deleting her account erases the conversation for both, at the service", async () => {
  expect((await rows("select 1 from messages")).length).toBeGreaterThan(0);
  const answer = await bea.context().request.post(`${world.server.origin}/api/auth/delete-user`, { headers: { origin: APP_ORIGIN }, data: { password: PASSWORD } });
  expect(answer.status(), await answer.text()).toBe(200);
  await expect.poll(async () => (await rows("select 1 from conversations")).length).toBe(0);
  expect(await rows("select 1 from messages")).toEqual([]);
  await expect(ana.getByText("No conversations yet")).toBeVisible();
});

test("no page reported an error", () => { expect(broken).toEqual([]); });
