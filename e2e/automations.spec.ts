// The email automation builder in a real browser (/admin/automations/<id>), on the built server with the demo community
// seeded (e2e/demo-world.ts): every pointer gesture of the canvas made with the mouse as a person makes it (press, move in
// steps, release) — a step dragged in from the palette, a card moved, arrows drawn from a way out to a card, an arrow
// chosen and removed, the background panned — then Save, switching on, and a member's approval starting a run whose
// first email reaches the outbox. A keyboard-only pass builds a join without the pointer. Every page fails on a console
// error, an uncaught error, a failed request or a Content Security Policy violation (the cards are placed through the
// CSSOM, never a style attribute, so a violation there would show here). Each test waits on what the page shows or what
// the database holds, never on time.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { startWorld, type World } from "./demo-world";

/** Where the builder's screenshots go (E2E_SHOTS), when set; none otherwise. */
const SHOTS = process.env.E2E_SHOTS;

let world: World;
let admin: Page;
let problems: string[];
let automationId = "";
test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1440, height: 900 } });
test.beforeAll(async ({ browser }) => {
  world = await startWorld();
  world.sql("insert into user_roles (user_id, role) values (?, 'admin') on conflict do nothing", world.member(3).id);
  admin = await world.signIn(browser, world.member(3).email, { admin: true });
  problems = await watch(admin);
});
test.afterAll(async () => {
  await admin?.context().close();
  await world?.stop();
});
test.afterEach(() => {
  expect(problems.splice(0)).toEqual([]);
});

/** Everything the page reports going wrong (as e2e/browser-pass.spec.ts watches): console errors, uncaught errors, failed requests and CSP violations. */
async function watch(page: Page): Promise<string[]> {
  const found: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") found.push(`console: ${m.text()}`); });
  page.on("pageerror", (e) => found.push(`uncaught: ${e.message}`));
  page.on("requestfailed", (r) => { if (!/ERR_ABORTED/.test(r.failure()?.errorText ?? "")) found.push(`request failed: ${r.url()} ${r.failure()?.errorText}`); });
  await page.exposeFunction("__cspViolation", (text: string) => found.push(`csp: ${text}`));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { __cspViolation: (t: string) => void }).__cspViolation(`${e.violatedDirective} blocked ${e.blockedURI}`);
    });
  });
  return found;
}

const go = async (page: Page, path: string) => {
  const answer = await page.goto(path, { waitUntil: "networkidle" });
  expect(answer?.status(), path).toBe(200);
};
/** Answers the page's confirm dialog with its action. */
const confirm = async (page: Page, action: string) => {
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: action, exact: true }).click();
  await expect(dialog).toBeHidden();
};

type Point = { x: number; y: number };
const card = (page: Page, id: string) => page.locator(`.aut-viewport [data-node="${id}"]`);
const wire = (page: Page, key: string) => page.locator(`.aut-viewport [data-wire="${key}"]`);
const centre = async (target: Locator): Promise<Point> => {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
/** A point in the canvas's own units, on the screen as the viewport is scrolled now. */
const onScreen = (page: Page, p: Point) => page.locator(".aut-viewport").evaluate((v, { x, y }) => {
  const r = v.getBoundingClientRect();
  return { x: r.left + v.clientLeft - v.scrollLeft + x, y: r.top + v.clientTop - v.scrollTop + y };
}, p);
/** Where a card is drawn, in canvas units: measured on the screen, so it is where the eye sees it. */
const drawnAt = (page: Page, id: string) => card(page, id).evaluate((c) => {
  const v = c.closest(".aut-viewport")!;
  const vr = v.getBoundingClientRect();
  const cr = c.getBoundingClientRect();
  return { x: Math.round(cr.left - vr.left - v.clientLeft + v.scrollLeft), y: Math.round(cr.top - vr.top - v.clientTop + v.scrollTop), w: Math.round(cr.width), h: Math.round(cr.height) };
});
const scrollOf = (page: Page) => page.locator(".aut-viewport").evaluate((v) => ({ x: v.scrollLeft, y: v.scrollTop }));

/** A drag as a hand makes it: press, a few small moves past the slop, then on in steps to the target, release. */
async function drag(page: Page, from: Point, to: Point) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 4, from.y + 6, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps: 15 });
  await page.mouse.up();
}
/** Scrolls the page so the palette and the whole canvas are in the window, as a person would before dragging. */
const showCanvas = (page: Page) => page.getByRole("group", { name: "Add a step" }).evaluate((el) => el.scrollIntoView({ block: "start" }));
/** Drags a palette tile so the new card's centre lands at canvas point `at`. */
async function dropStep(page: Page, tile: string, at: Point) {
  await drag(page, await centre(page.getByRole("group", { name: "Add a step" }).getByRole("button", { name: `Add ${tile}` })), await onScreen(page, at));
}
/** Draws an arrow: from a card's way out (its dot) onto another card. */
async function join(page: Page, from: string, port: string, to: string) {
  await drag(page, await centre(card(page, from).locator(`[data-port="${port}"]`)), await centre(card(page, to)));
  await expect(wire(page, `${from}:${port}`)).toHaveCount(1);
}
/** An arrow's ends and middle, in canvas units, as drawn. */
const wireEnds = (page: Page, key: string) => wire(page, key).evaluate((p: SVGPathElement) => {
  const len = p.getTotalLength();
  const at = (l: number) => { const q = p.getPointAtLength(l); return { x: Math.round(q.x), y: Math.round(q.y) }; };
  return { start: at(0), end: at(len) };
});
/** Points along an arrow (its ends left out) that fall inside a card: an arrow drawn behind a card hides there. */
const hiddenBehindCards = (page: Page, key: string) => wire(page, key).evaluate((p: SVGPathElement) => {
  const cards = [...document.querySelectorAll<HTMLElement>(".aut-viewport [data-node]")].map((c) => {
    const x = parseFloat(c.style.getPropertyValue("--x"));
    const y = parseFloat(c.style.getPropertyValue("--y"));
    return { id: c.dataset.node, x, y, r: x + c.offsetWidth, b: y + c.offsetHeight };
  });
  const len = p.getTotalLength();
  const inside: string[] = [];
  for (let l = 10; l < len - 10; l += 4) {
    const q = p.getPointAtLength(l);
    const hit = cards.find((c) => q.x > c.x + 1 && q.x < c.r - 1 && q.y > c.y + 1 && q.y < c.b - 1);
    if (hit) inside.push(`${hit.id} at ${Math.round(q.x)},${Math.round(q.y)}`);
  }
  return inside;
});
/** The middle of an arrow on the screen, where a click chooses it. */
const wireMiddle = (page: Page, key: string) => wire(page, key).evaluate((p: SVGPathElement) => {
  const q = p.getPointAtLength(p.getTotalLength() / 2);
  const m = p.getScreenCTM()!;
  return { x: q.x * m.a + q.y * m.c + m.e, y: q.x * m.b + q.y * m.d + m.f };
});
/** A way out's dot centre, in canvas units. */
const portAt = async (page: Page, id: string, port: string) => {
  const c = await centre(card(page, id).locator(`[data-port="${port}"]`));
  const origin = await onScreen(page, { x: 0, y: 0 });
  return { x: Math.round(c.x - origin.x), y: Math.round(c.y - origin.y) };
};

const NODE_W = 240;
/** The finished graph's places (each card's top-left): trigger, then a zigzag the 1440×900 viewport shows whole. */
const PLACES = { "email-1": { x: 80, y: 240 }, "wait-1": { x: 384, y: 240 }, "condition-1": { x: 384, y: 400 }, "email-2": { x: 80, y: 544 } } as const;

test("an admin draws an automation with the mouse: steps dragged in, a card moved, arrows drawn, one removed and undone", async () => {
  await go(admin, "/admin/automations");
  await admin.getByRole("button", { name: "New automation" }).click();
  await admin.getByLabel("Name").fill("Welcome new members");
  await admin.getByRole("button", { name: "Create automation" }).click();
  await admin.waitForURL((u) => /^\/admin\/automations\/[^/]+$/.test(u.pathname));
  automationId = new URL(admin.url()).pathname.split("/").pop()!;
  await expect(admin.getByRole("heading", { level: 1, name: "Welcome new members" })).toBeVisible();
  await expect(card(admin, "trigger")).toBeVisible();
  expect(await drawnAt(admin, "trigger")).toEqual({ x: 80, y: 80, w: 240, h: 96 });
  await showCanvas(admin);

  // Three kinds dragged in from the palette, each landing centred where it was let go.
  await dropStep(admin, "Send an email", { x: PLACES["email-1"].x + 120, y: PLACES["email-1"].y + 48 });
  await expect(card(admin, "email-1")).toBeVisible();
  expect(await drawnAt(admin, "email-1")).toEqual({ ...PLACES["email-1"], w: 240, h: 96 });
  await expect(admin.locator(".aut-ghost")).toHaveCount(0);
  await dropStep(admin, "Wait", { x: 560, y: 600 });
  await expect(card(admin, "wait-1")).toBeVisible();
  expect(await drawnAt(admin, "wait-1")).toEqual({ x: 440, y: 552, w: 240, h: 96 });
  await dropStep(admin, "Yes or no", { x: PLACES["condition-1"].x + 120, y: PLACES["condition-1"].y + 48 });
  await expect(card(admin, "condition-1")).toBeVisible();
  await dropStep(admin, "Send an email", { x: PLACES["email-2"].x + 120, y: PLACES["email-2"].y + 48 });
  await expect(card(admin, "email-2")).toBeVisible();
  await expect(admin.getByText("5 of 40 steps")).toBeVisible();

  // A card dragged by its body to a new place stays there.
  const grab = await centre(card(admin, "wait-1"));
  const by = { x: PLACES["wait-1"].x - 440, y: PLACES["wait-1"].y - 552 };
  await drag(admin, grab, { x: grab.x + by.x, y: grab.y + by.y });
  expect(await drawnAt(admin, "wait-1")).toEqual({ ...PLACES["wait-1"], w: 240, h: 96 });

  // Arrows from each way out onto the next card, each meeting its dot and its card's top.
  await join(admin, "trigger", "next", "email-1");
  await join(admin, "email-1", "next", "wait-1");
  await join(admin, "wait-1", "next", "condition-1");
  await join(admin, "condition-1", "yes", "email-2");
  for (const [from, port, to] of [["trigger", "next", "email-1"], ["email-1", "next", "wait-1"], ["wait-1", "next", "condition-1"], ["condition-1", "yes", "email-2"]] as const) {
    const ends = await wireEnds(admin, `${from}:${port}`);
    const dot = await portAt(admin, from, port);
    const top = await drawnAt(admin, to);
    expect(Math.abs(ends.start.x - dot.x) + Math.abs(ends.start.y - dot.y), `${from} ${port} leaves its dot`).toBeLessThanOrEqual(2);
    // The head stops 8px above the card's top, on its input dot (14px), so the dot never hides it.
    expect(ends.end, `${from} ${port} points at ${to}'s dot`).toEqual({ x: top.x + NODE_W / 2, y: top.y - 8 });
    // Beside (Send an email → Wait) or below, every arrow runs in the open, never behind a card.
    expect(await hiddenBehindCards(admin, `${from}:${port}`), `${from} ${port}`).toEqual([]);
  }
  await expect(admin.getByRole("button", { name: /^Arrow from Yes or no: She has a portrait \(Yes\) to Send an email/ })).toHaveCount(1);
  await expect(admin.getByRole("heading", { name: "Problems (4)" })).toBeVisible();

  // An arrow chosen with a click and taken away with Delete; Undo brings it back.
  await admin.mouse.click(...Object.values(await wireMiddle(admin, "wait-1:next")) as [number, number]);
  await expect(wire(admin, "wait-1:next")).toHaveAttribute("aria-pressed", "true");
  await expect(admin.getByRole("button", { name: /^Remove arrow/ })).toBeVisible();
  await admin.keyboard.press("Delete");
  await expect(wire(admin, "wait-1:next")).toHaveCount(0);
  await expect(admin.getByRole("heading", { name: "Problems (6)" })).toBeVisible();
  await admin.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(wire(admin, "wait-1:next")).toHaveCount(1);
  await expect(admin.getByRole("heading", { name: "Problems (4)" })).toBeVisible();
});

test("the inspector fills both emails, the problems empty out, and Save keeps every card where it was put", async () => {
  const fill = async (id: string, subject: string, words: string) => {
    await card(admin, id).click();
    const settings = admin.getByRole("region", { name: "Send an email" });
    await settings.getByLabel("Subject").fill(subject);
    await settings.getByLabel("Words").fill(words);
  };
  await fill("email-1", "Welcome, {{first_name}}", "We’re glad you’re here.\n\nYour account: {{account_link}}");
  await expect(admin.getByRole("heading", { name: "Problems (2)" })).toBeVisible();
  await fill("email-2", "Your portrait looks great", "Thanks for adding it, {{first_name}}.");
  await expect(admin.getByRole("heading", { name: "No problems" })).toBeVisible();
  await expect(admin.getByText("Ready to switch on once it’s saved.")).toBeVisible();

  if (SHOTS) {
    await card(admin, "email-1").click();
    await admin.evaluate(() => window.scrollTo(0, 0));
    await admin.screenshot({ path: `${SHOTS}/builder-1440.png`, fullPage: true });
  }

  await admin.getByRole("button", { name: "Save", exact: true }).click();
  await expect(admin.getByText("All changes saved.")).toBeVisible();
  await go(admin, `/admin/automations/${automationId}`);
  for (const [id, at] of Object.entries(PLACES)) expect(await drawnAt(admin, id), id).toEqual({ ...at, w: 240, h: 96 });
  await expect(wire(admin, "condition-1:yes")).toHaveCount(1);
  await expect(admin.getByRole("heading", { name: "No problems" })).toBeVisible();
});

test("the background pans with a drag, and Fit brings the cards back", async () => {
  await showCanvas(admin);
  const before = await scrollOf(admin);
  const empty = await onScreen(admin, { x: 680, y: 140 });
  await drag(admin, empty, { x: empty.x - 300, y: empty.y - 200 });
  const panned = await scrollOf(admin);
  expect(panned.x - before.x).toBeGreaterThan(250);
  expect(panned.y - before.y).toBeGreaterThan(150);
  // A pan neither chooses nor moves a card.
  for (const [id, at] of Object.entries(PLACES)) expect(await drawnAt(admin, id), id).toEqual({ ...at, w: 240, h: 96 });
  await admin.getByRole("button", { name: "Fit", exact: true }).click();
  await expect.poll(() => scrollOf(admin)).toEqual(before);
});

test("switched on through the confirm, then approving an applicant starts her run and its first email reaches the outbox", async () => {
  await admin.getByRole("tab", { name: "Settings" }).click();
  await admin.getByRole("switch", { name: "On" }).click();
  await confirm(admin, "Switch on");
  await expect(admin.getByRole("switch", { name: "On" })).toBeChecked();
  await expect(admin.getByRole("region", { name: "Summary" }).getByText("On", { exact: true })).toBeVisible();

  await go(admin, "/admin/applications");
  const stella = admin.getByRole("region", { name: "Applications" }).getByRole("article", { name: "Stella Murphy (Demo)" });
  await stella.getByRole("button", { name: "Approve Stella Murphy (Demo)" }).click();
  await confirm(admin, "Approve");
  await expect(stella.getByText("Approved", { exact: true })).toBeVisible();

  // The approval wakes the worker at once (engine.server.ts `wake`), so the run is walked to its wait without the minute's tick.
  const who = world.sql(`select u.id, u.email from "user" u where u.name = 'Stella Murphy (Demo)'`)[0] as { id: string; email: string };
  await expect.poll(() => world.sql(
    "select s.node_id as node, s.outcome from automation_steps s join automation_runs r on r.id = s.run_id where r.automation_id = ? and r.user_id = ? order by s.id",
    automationId, who.id,
  )).toEqual([{ node: "trigger", outcome: "started" }, { node: "email-1", outcome: "sent" }]);
  expect(world.sql("select status, node_id as node from automation_runs where automation_id = ?", automationId)).toEqual([{ status: "waiting", node: "wait-1" }]);
  const mail = world.sql("select recipient, subject, body from outbox where topic = ?", `automation:${automationId}`) as { recipient: string; subject: string; body: string }[];
  expect(mail.map((m) => [m.recipient, m.subject])).toEqual([[who.email, "Welcome, Stella"]]);
  expect(mail[0]!.body).toContain("We’re glad you’re here.");

  await go(admin, `/admin/automations/${automationId}?tab=runs`);
  const runs = admin.getByRole("list", { name: "Runs" });
  await expect(runs.getByText("Stella Murphy (Demo)", { exact: true })).toBeVisible();
  const steps = runs.getByRole("list", { name: "Stella Murphy (Demo)’s steps" });
  await expect(steps.getByRole("listitem")).toHaveText([/Started: Trigger: A member is approved/, /Email sent: Send an email: Welcome, \{\{first_name\}\}/]);
  await expect(runs.getByText("Waiting", { exact: true })).toBeVisible();
});

test("on a phone the builder still reaches the canvas, the cards and the inspector", async () => {
  await admin.setViewportSize({ width: 390, height: 844 });
  await go(admin, `/admin/automations/${automationId}`);
  const viewport = admin.locator(".aut-viewport");
  await expect(viewport).toBeVisible();
  const box = (await viewport.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await admin.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await card(admin, "email-1").click();
  const settings = admin.getByRole("region", { name: "Send an email" });
  await expect(settings.getByLabel("Subject")).toHaveValue("Welcome, {{first_name}}");
  const panel = (await settings.boundingBox())!;
  expect(panel.x + panel.width).toBeLessThanOrEqual(390);
  if (SHOTS) {
    await admin.evaluate(() => window.scrollTo(0, 0));
    await admin.screenshot({ path: `${SHOTS}/builder-390.png`, fullPage: true });
  }
  await admin.setViewportSize({ width: 1440, height: 900 });
});

test("with the keyboard only: a step added with its button, joined through “Then go to”, moved with the arrow keys", async () => {
  await go(admin, "/admin/automations");
  await admin.getByRole("button", { name: "New automation" }).focus();
  await admin.keyboard.press("Enter");
  await admin.keyboard.type("Keyboard only");
  await admin.keyboard.press("Enter");
  await expect(admin.getByRole("heading", { level: 1, name: "Keyboard only" })).toBeVisible();

  await admin.getByRole("button", { name: "Add Send an email" }).focus();
  await admin.keyboard.press("Enter");
  const email = card(admin, "email-1");
  await expect(email).toBeFocused();
  // Nothing was chosen, so it stands alone; the trigger's "Then go to" joins it.
  await expect(wire(admin, "trigger:next")).toHaveCount(0);
  await card(admin, "trigger").focus();
  await expect(admin.getByRole("region", { name: "Trigger" })).toBeVisible();
  const goTo = admin.getByRole("region", { name: "Trigger" }).getByRole("combobox", { name: "Then go to" });
  await goTo.focus();
  await admin.keyboard.press("ArrowDown");
  const option = admin.getByRole("option", { name: "step 2, Send an email: No subject yet" });
  await expect(option).toBeVisible();
  await admin.keyboard.press("End");
  await admin.keyboard.press("Enter");
  await expect(goTo).toContainText("step 2, Send an email: No subject yet");
  await expect(wire(admin, "trigger:next")).toHaveCount(1);

  await showCanvas(admin);
  await email.focus();
  const before = await drawnAt(admin, "email-1");
  await admin.keyboard.press("ArrowRight");
  await admin.keyboard.press("ArrowRight");
  await admin.keyboard.press("Shift+ArrowDown");
  expect(await drawnAt(admin, "email-1")).toEqual({ ...before, x: before.x + 16, y: before.y + 40 });
  const ends = await wireEnds(admin, "trigger:next");
  expect(ends.end).toEqual({ x: before.x + 16 + NODE_W / 2, y: before.y + 40 - 8 });
  await admin.keyboard.press("Control+z");
  expect(await drawnAt(admin, "email-1")).toEqual(before);
});
