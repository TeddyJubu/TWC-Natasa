// The email automation builder in a real browser (/admin/automations/<id>), on the built server with the demo community
// seeded (e2e/demo-world.ts). First its Steps view, where everyone starts: a tile dragged into place, a step dragged to
// another, all of it again with the keyboard alone, and with a finger. Then the map: every pointer gesture of the canvas made with the mouse as a person makes it (press, move in
// steps, release) — a step dragged in from the palette, a card moved, arrows drawn from a way out to a card, an arrow
// chosen and removed, the background panned — then Save, switching on, and a member's approval starting a run whose
// first email reaches the outbox. A keyboard-only pass builds a join without the pointer, and a phone pass draws one with
// real touches (sent through the browser's own input, so its scrolling and pinching answer them). Every page fails on a console
// error, an uncaught error, a failed request or a Content Security Policy violation (the cards are placed through the
// CSSOM, never a style attribute, so a violation there would show here). Each test waits on what the page shows or what
// the database holds, never on time.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { sendOrigin } from "../scripts/live-check.ts";
import { APP_ORIGIN } from "../test-built/harness";
import { PASSWORD, startWorld, type World } from "./demo-world";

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
  admin = await world.signIn(browser, world.member(3).email);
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

/** A new automation from one of the ready-made cards; answers its id. */
async function create(page: Page, recipe: RegExp) {
  await page.getByRole("button", { name: "New automation", exact: true }).click();
  await page.getByRole("dialog", { name: "What should it do?" }).getByRole("button", { name: recipe }).click();
  await page.waitForURL((u) => /^\/admin\/automations\/[^/]+$/.test(u.pathname));
  await expect(page.getByRole("list", { name: "Steps" })).toBeVisible();
  return new URL(page.url()).pathname.split("/").pop()!;
}
/** From the steps to the map. */
const openMap = async (page: Page) => {
  await page.getByRole("button", { name: "Map", exact: true }).click();
  await expect(card(page, "trigger")).toBeVisible();
};
/** The steps as they read down the page: "Step 2, Wait: Wait 1 day". */
const stepNames = (page: Page) => page.locator(".aut-step-open").evaluateAll((all) => all.map((s) => s.getAttribute("aria-label")));
const step = (page: Page, n: number) => page.getByRole("button", { name: new RegExp(`^Step ${n}, `) });
const savedSteps = (id: string) => {
  const { graph } = world.sql("select graph from automations where id = ?", id)[0] as { graph: string };
  const { nodes, edges } = JSON.parse(graph) as { nodes: { id: string }[]; edges: { from: string; port: string; to: string }[] };
  return { nodes: nodes.length, edges: edges.map((e) => `${e.from}:${e.port}>${e.to}`).sort() };
};

test("the steps with the mouse: a ready-made start, a tile dragged into a gap, a step dragged onto a side, written and saved", async () => {
  await go(admin, "/admin/automations");
  const id = await create(admin, /^Ask for a photo/);
  expect(await stepNames(admin)).toEqual(["Step 1, Start: An admin adds her", "Step 2, Ask yes or no: Does she have a photo?", "Step 3, Send an email: Add a photo, so members know it’s you. Right away"]);

  const gap = (key: string) => admin.locator(`[data-slot="${key}"]`);
  await drag(admin, await centre(admin.getByRole("button", { name: "Wait: add at the end" })), await centre(gap("main|0")));
  const wait = admin.getByRole("dialog", { name: "How long should it wait?" });
  await wait.getByRole("button", { name: "3 days" }).click();
  await wait.getByRole("button", { name: "Done" }).click();
  await expect(step(admin, 2)).toBeFocused();
  expect((await stepNames(admin))[1]).toBe("Step 2, Wait: Wait 3 days");
  await expect(admin.getByText("When you add a member, she gets up to 1 email after 3 days.")).toBeVisible();

  // The wait, dragged by its card to the No side, above the email; the drag opens nothing.
  await gap("main|1").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await drag(admin, await centre(step(admin, 2)), await centre(admin.getByRole("region", { name: "No side of step 3" }).locator("[data-slot]").first()));
  await expect.poll(async () => (await stepNames(admin)).map((s) => s!.split(":")[0])).toEqual(["Step 1, Start", "Step 2, Ask yes or no", "Step 3, Wait", "Step 4, Send an email"]);
  await expect(admin.getByRole("dialog")).toHaveCount(0);
  await expect(admin.locator(".aut-ghost")).toHaveCount(0);
  // Let go on the gap just under itself, it stays where it is, though another gap is within reach.
  const own = await centre(step(admin, 3));
  await drag(admin, own, await centre(admin.getByRole("region", { name: "No side of step 2" }).locator("[data-slot]").nth(1)));
  await expect.poll(async () => (await stepNames(admin)).map((s) => s!.split(":")[0])).toEqual(["Step 1, Start", "Step 2, Ask yes or no", "Step 3, Wait", "Step 4, Send an email"]);
  // Escape lets go of a drag where it was.
  const held = await centre(step(admin, 4));
  await admin.mouse.move(held.x, held.y);
  await admin.mouse.down();
  await admin.mouse.move(held.x, held.y - 60, { steps: 5 });
  await expect(admin.locator(".aut-ghost")).toHaveCount(1);
  await admin.keyboard.press("Escape");
  await expect(admin.locator(".aut-ghost")).toHaveCount(0);
  // Escape held down repeats; that is still the same key, and the release opens nothing.
  await admin.locator("body").dispatchEvent("keydown", { key: "Escape", repeat: true });
  await admin.mouse.up();
  await expect(admin.getByRole("dialog")).toHaveCount(0);

  await admin.getByRole("button", { name: "Save", exact: true }).click();
  await expect(admin.getByText("All changes saved.")).toBeVisible();
  expect(savedSteps(id)).toEqual({ nodes: 4, edges: ["has-photo:no>wait-1", "trigger:next>has-photo", "wait-1:next>photo"] });
});

test("the steps with the keyboard alone: one added with +, written, moved, and the focus always somewhere sensible", async () => {
  const press = (key: string) => admin.keyboard.press(key);
  await go(admin, "/admin/automations");
  await admin.getByRole("button", { name: "New automation", exact: true }).focus();
  await press("Enter");
  await admin.getByRole("button", { name: /^Start from nothing/ }).focus();
  await press("Enter");
  await expect(admin.getByRole("list", { name: "Steps" })).toBeVisible();
  await admin.getByRole("button", { name: "Add a step after the start" }).focus();
  await press("Enter");
  await expect(admin.getByRole("menuitem", { name: "Send an email" })).toBeFocused();
  await press("Enter");
  await expect(admin.getByRole("textbox", { name: "Subject" })).toBeFocused();
  await admin.keyboard.type("Hello");
  await admin.getByRole("textbox", { name: "Words" }).focus();
  await admin.keyboard.type("So glad you’re here.");
  // What she'll see is the mail itself, drawn by the server a moment after she stops typing.
  await expect(admin.getByRole("figure", { name: "What she’ll see" }).frameLocator("iframe").getByText("So glad you’re here.")).toBeVisible();
  await press("Escape");
  await expect(step(admin, 2)).toBeFocused();
  await admin.getByRole("button", { name: "Add a step after the start" }).focus();
  await press("Enter");
  await expect(admin.getByRole("menuitem", { name: "Send an email" })).toBeFocused();
  await press("ArrowDown");
  await press("Enter");
  await admin.getByRole("dialog", { name: "How long should it wait?" }).waitFor();
  await press("Escape");
  await expect(step(admin, 2)).toBeFocused();
  await admin.getByRole("button", { name: "More for step 2" }).focus();
  await press("Enter");
  await expect(admin.getByRole("menuitem", { name: "Change" })).toBeFocused();
  await press("ArrowDown");
  await press("Enter");
  await expect(admin.getByRole("button", { name: "Put it here, after step 3" })).toBeFocused();
  await press("Enter");
  await expect(step(admin, 3)).toBeFocused();
  expect(await stepNames(admin)).toEqual(["Step 1, Start: A member is approved", "Step 2, Send an email: Hello. Right away", "Step 3, Wait: Wait 1 day"]);
  await press("Control+z");
  await expect.poll(async () => (await stepNames(admin))[1]).toBe("Step 2, Wait: Wait 1 day");
  await admin.getByRole("button", { name: "Save", exact: true }).click();
  await expect(admin.getByText("All changes saved.")).toBeVisible();
});

test("an email's preview is the mail itself, drawn in the layout it is sent in, in the reader's own area, its pictures loading", async () => {
  await go(admin, "/admin/automations");
  await create(admin, /^Welcome new members/);
  await step(admin, 2).click();
  const dialog = admin.getByRole("dialog", { name: "Write the email" });
  const mail = dialog.frameLocator("iframe[title='The email, drawn as it is sent']");
  // A reader with no single area: the black banner, the headline, the picture the welcome has, no seal.
  await expect(mail.getByRole("heading", { level: 1 })).toContainText("Welcome, Maya");
  await expect(mail.locator("img[src^='/email/logo-white.png']")).toHaveCount(1);
  await expect(mail.locator("img[src*='/email/seal-']")).toHaveCount(0);
  const loaded = (selector: string) => mail.locator(selector).evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0);
  await expect.poll(() => loaded("img[src^='/email/art-map-three.png']")).toBe(true);
  // Western Queens: its band, name and seal, and the picture of its seal loads too.
  await dialog.getByRole("combobox", { name: "Reader lives in" }).click();
  await admin.getByRole("option", { name: "Western Queens" }).click();
  await expect(mail.getByText("LYRA")).toBeVisible();
  await expect.poll(() => loaded("img[src^='/email/seal-western-queens.png']")).toBe(true);
  // On a computer the frame is as wide as the mail, so the column scrolls across it.
  await dialog.getByRole("combobox", { name: "Seen on" }).click();
  await admin.getByRole("option", { name: "A computer" }).click();
  await expect.poll(() => dialog.locator(".aut-mail-frame iframe").evaluate((f) => f.getBoundingClientRect().width)).toBe(640);
});

test("an admin draws an automation with the mouse: steps dragged in, a card moved, arrows drawn, one removed and undone", async () => {
  await go(admin, "/admin/automations");
  automationId = await create(admin, /^Start from nothing/);
  await openMap(admin);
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
  await expect(admin.getByText("Ready to switch on, at the top.")).toBeVisible();

  if (SHOTS) {
    await card(admin, "email-1").click();
    await admin.evaluate(() => window.scrollTo(0, 0));
    await admin.screenshot({ path: `${SHOTS}/builder-1440.png`, fullPage: true });
  }

  await admin.getByRole("button", { name: "Save", exact: true }).click();
  await expect(admin.getByText("All changes saved.")).toBeVisible();
  await go(admin, `/admin/automations/${automationId}`);
  await openMap(admin);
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
  await admin.getByRole("switch", { name: "Send these emails" }).click();
  await confirm(admin, "Switch on");
  await expect(admin.getByRole("switch", { name: "Send these emails" })).toBeChecked();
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
  const runs = admin.getByRole("list", { name: "Who’s in it" });
  await expect(runs.getByText("Stella Murphy (Demo)", { exact: true })).toBeVisible();
  const steps = runs.getByRole("list", { name: "Stella Murphy (Demo)’s steps" });
  await expect(steps.getByRole("listitem")).toHaveText([/Started: A member is approved/, /Email sent: Welcome, \(her first name\)/]);
  await expect(runs.getByText("Waiting", { exact: true })).toBeVisible();
});

test("on a phone the builder still reaches the canvas, the cards and the inspector", async () => {
  await admin.setViewportSize({ width: 390, height: 844 });
  await go(admin, `/admin/automations/${automationId}`);
  expect(await admin.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await openMap(admin);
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

test("the map with the keyboard only: a step added with its button, joined through “Then go to”, moved with the arrow keys", async () => {
  await go(admin, "/admin/automations");
  await create(admin, /^Start from nothing/);
  await openMap(admin);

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

// ---------- A phone, by touch ----------

type Touch = (type: "touchStart" | "touchMove" | "touchEnd", ...points: Point[]) => Promise<void>;
/** Fingers: raw touches through the browser's input, so it scrolls, cancels and clicks as it does for a real one. */
async function fingers(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  /** A hand's pause after lifting: Chrome drops a tap that comes within a tenth of a second of a drag. */
  const rest = () => page.waitForTimeout(300);
  const touch: Touch = async (type, ...points) => { await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((p, id) => ({ x: p.x, y: p.y, id })) }); };
  const between = (a: Point, b: Point, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  return {
    /** One finger down at `from`, over to `to` in steps, held there until `until` (if any), then up. */
    async drag(from: Point, to: Point, until?: () => Promise<void>) {
      await touch("touchStart", from);
      for (let i = 1; i <= 12; i++) { await touch("touchMove", between(from, to, i / 12)); await page.evaluate(() => new Promise(requestAnimationFrame)); }
      await until?.();
      await touch("touchEnd");
      await rest();
    },
    /** Two fingers about `at`, from `gap` apart to `to` apart. */
    async pinch(at: Point, gap: number, to: number) {
      const pair = (g: number) => [{ x: at.x - g / 2, y: at.y }, { x: at.x + g / 2, y: at.y }];
      await touch("touchStart", ...pair(gap));
      for (let i = 1; i <= 8; i++) { await touch("touchMove", ...pair(gap + ((to - gap) * i) / 8)); await page.evaluate(() => new Promise(requestAnimationFrame)); }
      await touch("touchEnd");
      await rest();
    },
  };
}

for (const width of [390, 320]) {
  test(`with a finger at ${width}px: steps added, swiped past, moved, joined and parted, the canvas zoomed, an email written, saved`, async ({ browser }) => {
    const context = await browser.newContext({ baseURL: world.server.origin, viewport: { width, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, reducedMotion: width === 320 ? "reduce" : "no-preference" });
    await sendOrigin(context, new URL(world.server.origin), APP_ORIGIN);
    const me = world.member(3);
    expect((await context.request.post("/api/auth/sign-in/email", { headers: { origin: APP_ORIGIN }, data: { email: me.email, password: PASSWORD } })).ok()).toBe(true);
    const page = await context.newPage();
    const wrong = await watch(page);
    const finger = await fingers(page);
    const palette = page.getByRole("group", { name: "Add a step" });
    const tools = page.getByRole("toolbar", { name: "Map tools" });
    const x = (id: string) => card(page, id).evaluate((c) => [parseFloat(c.style.getPropertyValue("--x")), parseFloat(c.style.getPropertyValue("--y"))]);
    /** Whole in the window, clear of the sticky menu bar and of the bar Save is in. */
    const inSight = (target: Locator) => expect.poll(() => target.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.querySelector("header")!.getBoundingClientRect().bottom;
      const foot = document.querySelector(".air-formbar[data-floats]")?.getBoundingClientRect().top ?? innerHeight;
      return r.top >= top - 1 && r.bottom <= foot + 1 && r.left >= 0 && r.right <= innerWidth;
    })).toBe(true);
    /** Nothing lies over the middle of it (a bar, a button). */
    const uncovered = (target: Locator) => expect.poll(() => target.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    })).toBe(true);

    await go(page, "/admin/automations");
    const id = await create(page, /^Start from nothing/);

    // The steps first: + adds under the finger, a swipe that starts on a card scrolls the page and moves nothing, and
    // the six dots drag the step.
    await page.getByRole("button", { name: "Add a step after the start" }).tap();
    await page.getByRole("menuitem", { name: "Wait" }).tap();
    await page.getByRole("button", { name: "Done" }).tap();
    await page.getByRole("button", { name: "Add a step after step 2" }).tap();
    await page.getByRole("menuitem", { name: "Send an email" }).tap();
    await page.getByRole("textbox", { name: "Subject" }).fill("Hello");
    await page.getByRole("button", { name: "Done" }).tap();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const order = async () => (await stepNames(page)).map((s) => s!.split(/[,:]/)[1]!.trim());
    expect(await order()).toEqual(["Start", "Wait", "Send an email"]);
    await step(page, 2).evaluate((el) => el.scrollIntoView({ block: "center" }));
    const top0 = await page.evaluate(() => scrollY);
    const onCard = await centre(step(page, 2));
    await finger.drag(onCard, { x: onCard.x, y: onCard.y + 150 });
    await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(top0);
    expect(await order()).toEqual(["Start", "Wait", "Send an email"]);
    await step(page, 2).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await finger.drag(await centre(page.locator("[data-grip]").first()), await centre(page.locator('[data-slot="main|2"]')));
    await expect.poll(order).toEqual(["Start", "Send an email", "Wait"]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    for (let n = 0; n < 4; n++) await page.getByRole("button", { name: "Undo", exact: true }).tap();
    await expect.poll(order).toEqual(["Start"]);
    await openMap(page);

    // Each step goes under the one chosen and is joined to it; the canvas brings it into the window.
    await card(page, "trigger").tap();
    for (const [tile, id] of [["Send an email", "email-1"], ["Wait", "wait-1"], ["Yes or no", "condition-1"], ["Send an email", "email-2"]] as const) {
      await palette.getByRole("button", { name: `Add ${tile}` }).tap();
      await expect(card(page, id)).toHaveAttribute("aria-pressed", "true");
      await inSight(card(page, id));
    }
    await card(page, "condition-1").tap();
    await palette.getByRole("button", { name: "Add Send an email" }).tap();
    await expect(wire(page, "condition-1:no")).toHaveCount(1);
    await expect(page.locator(".aut-viewport [data-node]")).toHaveCount(6);
    await uncovered(page.getByRole("button", { name: "Save", exact: true }));
    await inSight(page.locator(".aut-viewport"));

    // A swipe that starts on a card looks around and moves nothing; past the canvas's end it moves the page.
    const viewport = page.locator(".aut-viewport");
    const before = await scrollOf(page);
    const was = await x("email-1");
    await card(page, "email-1").scrollIntoViewIfNeeded();
    await inSight(card(page, "email-1"));
    let from = await centre(card(page, "email-1"));
    const top = await scrollOf(page);
    await finger.drag(from, { x: from.x, y: from.y - 120 });
    await expect.poll(async () => (await scrollOf(page)).y).toBeGreaterThan(top.y + 60);
    expect(await x("email-1")).toEqual(was);
    expect(before.y).toBeGreaterThan(0);
    await card(page, "email-1").tap(); // so the chosen card, the one a finger drags, is not among those swiped past
    const page0 = await page.evaluate(() => scrollY);
    for (let swipes = 0; swipes < 8 && (await page.evaluate(() => scrollY)) < page0 + 60; swipes++) {
      const low = (await viewport.boundingBox())!;
      await finger.drag({ x: low.x + 8, y: low.y + low.height - 40 }, { x: low.x + 8, y: low.y + low.height - 240 });
    }
    expect(await viewport.evaluate((v) => v.scrollHeight - v.clientHeight - v.scrollTop)).toBeLessThan(2);
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(page0 + 60);

    // The chosen card is dragged; held at the canvas's edge, it takes the canvas with it.
    await tools.getByRole("button", { name: "Fit" }).tap();
    await viewport.evaluate((v) => v.scrollIntoView({ block: "center" }));
    await expect.poll(() => viewport.evaluate((v) => { const r = v.getBoundingClientRect(); return [...v.querySelectorAll("[data-node]")].every((c) => { const q = c.getBoundingClientRect(); return q.left >= r.left && q.right <= r.right && q.top >= r.top && q.bottom <= r.bottom; }); })).toBe(true);
    await card(page, "email-2").tap();
    const [x0, y0] = await x("email-2");
    from = await centre(card(page, "email-2"));
    const edge = (await viewport.boundingBox())!;
    await finger.drag(from, { x: edge.x + edge.width - 8, y: from.y }, async () => { await expect.poll(async () => (await x("email-2"))[0]!).toBeGreaterThan(x0! + edge.width * 1.5); });
    expect((await x("email-2"))[1]).toBe(y0);
    await tools.getByRole("button", { name: "Undo" }).tap();
    await expect.poll(() => x("email-2")).toEqual([x0, y0]);

    // A dot dragged to a card joins them, let go on the card or on the dot at its top; a tap chooses the arrow.
    await tools.getByRole("button", { name: "Fit" }).tap();
    await viewport.evaluate((v) => v.scrollIntoView({ block: "center" }));
    const dot = await centre(card(page, "email-2").locator('[data-port="next"]'));
    const aim = (await card(page, "email-3").boundingBox())!;
    await finger.drag(dot, { x: aim.x + aim.width / 2, y: aim.y - 6 });
    await expect(wire(page, "email-2:next")).toHaveCount(1);
    const on = await wireMiddle(page, "trigger:next");
    await page.touchscreen.tap(on.x, on.y);
    await expect(wire(page, "trigger:next")).toHaveAttribute("aria-pressed", "true");
    const remove = page.getByRole("button", { name: /^Remove arrow/ });
    await inSight(remove);
    await uncovered(remove);
    await remove.tap();
    await expect(wire(page, "trigger:next")).toHaveCount(0);
    await tools.getByRole("button", { name: "Undo" }).tap();
    await expect(wire(page, "trigger:next")).toHaveCount(1);

    // Two fingers zoom the canvas, never the page; + and − do it without them.
    const wide = async () => (await card(page, "trigger").boundingBox())!.width;
    const small = await wide();
    await viewport.evaluate((v) => v.scrollIntoView({ block: "center" }));
    await finger.pinch(await centre(viewport), 80, 200);
    await expect.poll(wide).toBeGreaterThan(small * 1.8);
    expect(await page.evaluate(() => visualViewport!.scale)).toBe(1);
    const large = await wide();
    await tools.getByRole("button", { name: "Zoom out" }).tap();
    expect(await wide()).toBeLessThan(large);

    // Edit step goes down to the panel; with the keyboard up, the field being written stays in sight; and back.
    for (const [id, subject] of [["email-1", "Welcome, {{first_name}}"], ["email-2", "Your portrait looks great"], ["email-3", "Add a portrait"]] as const) {
      await tools.getByRole("button", { name: "Fit" }).tap();
      await viewport.evaluate((v) => v.scrollIntoView({ block: "center" }));
      await card(page, id).tap();
      await page.getByRole("button", { name: "Edit step" }).tap();
      const panel = page.getByRole("region", { name: "Send an email" });
      await panel.getByLabel("Subject").tap();
      await page.setViewportSize({ width, height: 440 });
      await inSight(panel.getByLabel("Subject"));
      await panel.getByLabel("Subject").pressSequentially(subject);
      await inSight(panel.getByLabel("Subject"));
      await panel.getByLabel("Words").tap();
      await panel.getByLabel("Words").pressSequentially("Hello.");
      await page.setViewportSize({ width, height: 740 });
      await page.getByRole("button", { name: "Back to the map" }).tap();
      await inSight(card(page, id));
    }
    await expect(page.getByRole("heading", { name: "No problems" })).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).tap();
    await expect(page.getByText("All changes saved.")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const saved = world.sql("select graph from automations where id = ?", id)[0] as { graph: string };
    expect((JSON.parse(saved.graph) as { nodes: unknown[]; edges: unknown[] }).nodes).toHaveLength(6);
    expect((JSON.parse(saved.graph) as { nodes: unknown[]; edges: unknown[] }).edges).toHaveLength(6);
    expect(wrong).toEqual([]);
    await context.close();
  });
}
