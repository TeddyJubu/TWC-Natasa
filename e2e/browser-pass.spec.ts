// One headless-browser pass over the built server (audit O-16, A-55): the home page, /join, the members' month view and
// signing in to /account, each failing on a console error, an uncaught error or a Content Security Policy violation.
// It also holds the computed-style checks the stylesheet tests can't make: the month grid's chip (C-7, A-45) and the
// sticky header's height against the page's scroll-padding (C-8, A-46). It starts the build in dist/ itself (`bun run
// build` first) against a stand-in Cal (e2e/fake-cal.ts), on a scratch DATA_DIR, with an account it makes there.
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { APP_ORIGIN, startBuiltServer, type BuiltServer } from "../test-built/harness";
import { startFakeCal, type FakeCal } from "./fake-cal";

let server: BuiltServer;
let cal: FakeCal;
const EMAIL = "browser-pass@example.com";
const PASSWORD = "a long browser-pass password";

test.beforeAll(async () => {
  cal = await startFakeCal();
  server = await startBuiltServer({ cal: cal.origin });
  const signUp = await fetch(`${server.origin}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: APP_ORIGIN },
    body: JSON.stringify({ name: "Browser Pass", email: EMAIL, password: PASSWORD }),
  });
  expect(signUp.status, await signUp.text()).toBe(200);
  // The confirmation email goes nowhere here, so the address is confirmed in the database, as its link would.
  const db = new DatabaseSync(join(server.dataDir, "twc.db"));
  db.prepare('update "user" set emailVerified = 1 where email = ?').run(EMAIL);
  db.close();
});
test.afterAll(async () => {
  await server?.stop();
  await cal?.stop();
});

/** Everything the page reports going wrong: console errors, uncaught errors and CSP violations, as text. */
async function watch(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text()}`); });
  page.on("pageerror", (e) => problems.push(`uncaught: ${e.message}`));
  page.on("requestfailed", (r) => { if (!/ERR_ABORTED/.test(r.failure()?.errorText ?? "")) problems.push(`request failed: ${r.url()} ${r.failure()?.errorText}`); });
  await page.exposeFunction("__cspViolation", (text: string) => problems.push(`csp: ${text}`));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { __cspViolation: (t: string) => void }).__cspViolation(`${e.violatedDirective} blocked ${e.blockedURI}`);
    });
  });
  return problems;
}

/** Opens a page, waits until it is quiet and checks it answered 200 with its h1. */
async function open(page: Page, path: string) {
  const response = await page.goto(`${server.origin}${path}`, { waitUntil: "networkidle" });
  expect(response?.status(), path).toBe(200);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
}

test.use({ viewport: { width: 1280, height: 900 } });

test("a button that says what it is doing keeps its arrow beside its words (Sign me up)", async ({ page }) => {
  await open(page, "/");
  const button = page.getByRole("button", { name: "Sign me up" });
  await button.scrollIntoViewIfNeeded();
  // Both read at one moment: the page above may still be taking its drawn height as it scrolls by, moving them together.
  const at = await button.evaluate((el) => {
    const [box, arrow] = [el.getBoundingClientRect(), el.querySelector("svg")!.getBoundingClientRect()];
    return { across: arrow.x - (box.x + box.width / 2), down: Math.abs(box.y + box.height / 2 - (arrow.y + arrow.height / 2)) };
  });
  expect(at.down).toBeLessThan(3);
  expect(at.across).toBeGreaterThan(0);
});

test("the home page draws with no console error or CSP violation, and its scroll-padding is the sticky header's height (C-8)", async ({ page }) => {
  const problems = await watch(page);
  await open(page, "/");
  const measure = () => page.evaluate(() => ({
    header: document.querySelector(".twc-header")!.getBoundingClientRect().height,
    padding: parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop),
    compact: document.querySelector(".twc-header--compact") !== null,
  }));
  const full = await measure();
  expect(full).toEqual({ header: 115, padding: 115, compact: false });
  await page.mouse.wheel(0, 2000);
  await expect(page.locator(".twc-header--compact")).toHaveCount(1);
  await expect.poll(measure).toEqual({ header: 60, padding: 60, compact: true });
  expect(problems).toEqual([]);
});

// Owner's decision, 2026-12-13: the header is always there, phones included, as one 72px row (60px compact) whose links
// scroll sideways; it used to scroll away below 1100px, 207px tall at 375px.
test("on a phone the header sticks as one row of links, and the page's scroll-padding is its height", async ({ page }) => {
  const problems = await watch(page);
  await page.setViewportSize({ width: 375, height: 740 });
  await open(page, "/");
  const measure = () => page.evaluate(() => {
    const header = document.querySelector(".twc-header")!;
    const nav = header.querySelector(".twc-nav")!;
    const tops = new Set([...nav.querySelectorAll("a")].filter((a) => a.getBoundingClientRect().width > 0).map((a) => Math.round(a.getBoundingClientRect().top)));
    return {
      top: header.getBoundingClientRect().top,
      header: header.getBoundingClientRect().height,
      padding: parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop),
      rows: tops.size,
      scrolls: nav.scrollWidth > nav.clientWidth,
      pageFits: document.documentElement.scrollWidth <= window.innerWidth,
    };
  });
  expect(await measure()).toEqual({ top: 0, header: 72, padding: 72, rows: 1, scrolls: true, pageFits: true });
  await page.mouse.wheel(0, 2000);
  await expect(page.locator(".twc-header--compact")).toHaveCount(1);
  await expect.poll(measure).toEqual({ top: 0, header: 60, padding: 60, rows: 1, scrolls: true, pageFits: true });
  await page.locator(".twc-nav").getByRole("link", { name: "Membership" }).click();
  await expect(page).toHaveURL(/\/membership$/);
  expect(problems).toEqual([]);
});

test("on a phone the link row opens on the current page's link, and scrolls to its end with Join in full", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [path, name] of [["/constellations", "Constellations"], ["/directory", "Directory"], ["/membership", "Membership"], ["/auth", "Log in"]] as const) {
    await open(page, path);
    const row = page.locator(".twc-nav");
    const inside = (label: string) => row.evaluate((nav, text) => {
      const a = [...nav.querySelectorAll("a")].find((el) => el.textContent!.trim() === text)!.getBoundingClientRect(), n = nav.getBoundingClientRect();
      return a.left >= n.left && a.right <= n.right - 19; // the row's 20px padding, within a pixel: it scrolls by whole ones
    }, label);
    await expect.poll(() => inside(name), path).toBe(true);
    await row.evaluate((nav) => { nav.scrollLeft = nav.scrollWidth; });
    await expect.poll(() => inside("Join"), path).toBe(true);
    // A keyboard reaches the pill in full too.
    await row.evaluate((nav) => { nav.scrollLeft = 0; });
    await page.locator(".twc-header").getByRole("link", { name: "Log in" }).focus();
    await page.keyboard.press("Tab");
    await expect.poll(() => inside("Join"), path).toBe(true);
  }
});

test("on a 320px phone the footer's pages are two aligned columns, each link a 44px target and each full name on one line", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await open(page, "/faq");
  const footer = await page.locator(".twc-footer").evaluate((el) => {
    const nav = [...el.querySelectorAll('nav[aria-label="Footer"] a')].map((a) => a.getBoundingClientRect());
    return {
      columns: new Set(nav.map((r) => Math.round(r.left))).size,
      small: [...el.querySelectorAll("a")].map((a) => a.getBoundingClientRect()).filter((r) => r.height < 44 || r.width < 44).length,
      names: [...el.querySelectorAll(".twc-footer__cons a > span")].map((s) => Math.round(s.getBoundingClientRect().height)),
      pageFits: document.documentElement.scrollWidth <= window.innerWidth,
    };
  });
  expect(footer).toEqual({ columns: 2, small: 0, names: [19, 19, 19, 19, 19], pageFits: true });
});

// The experience tiles are 3:4.1 until their words need more; the photo or tile beside a taller one used to stay short and
// leave a bare strip under it, and the notes sat against the description. At 320px the zip search keeps one line.
test("on a phone the home page's tiles fill their rows, their words fit, and the zip search stays on one line", async ({ page }) => {
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 740 });
    await open(page, "/");
    const found = await page.evaluate(() => {
      const box = (el: Element) => el.getBoundingClientRect();
      const tiles = [...document.querySelectorAll(".twc-grid6 > .twc-tile")];
      return {
        tiles: tiles.length,
        short: tiles.filter((t, i) => Math.abs(box(t).height - box(tiles[i % 2 ? i - 1 : i + 1]!).height) > 1).length,
        spilling: tiles.filter((t) => t.matches("article") && (t.scrollWidth > t.clientWidth || [...t.querySelectorAll("h3")].some((h) => h.scrollWidth > h.clientWidth))).length,
        touching: tiles.filter((t) => t.querySelector(".p") && box(t.querySelector(".p")!).top - box(t.querySelector(".h")!).bottom < 17).length,
        findLine: Math.abs(box(document.querySelector(".twc-find input")!).bottom - box(document.querySelector(".twc-find__form button")!).bottom) < 2,
        pageFits: document.documentElement.scrollWidth <= window.innerWidth,
      };
    });
    expect(found, `${width}px`).toEqual({ tiles: 12, short: 0, spilling: 0, touching: 0, findLine: true, pageFits: true });
  }
});

// The live band's status with its member number is longer than the 230px column: it ran off the right edge ("172 memb"),
// which a page-width check can't see. No Notion here, so the words are put in as the live site has them.
test("the live constellation's status fits its band with the member number in it, clear of the name, at every width", async ({ page }) => {
  await open(page, "/");
  await page.locator("details.twc-cband .twc-cband__st").first().evaluate((el) => { el.firstChild!.textContent = "Live · Founding 50 · 1,172 members"; });
  for (const width of [320, 390, 768, 1100, 1101, 1200, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    const found = await page.locator("details.twc-cband").first().evaluate((band) => {
      const words = (selector: string) => { const r = document.createRange(); r.selectNodeContents(band.querySelector(selector)!); return r.getBoundingClientRect(); };
      const [no, name, status] = [words(".twc-cband__no"), words(".twc-cband__name"), words(".twc-cband__st")];
      const apart = (a: DOMRect, b: DOMRect) => a.right + 8 <= b.left || b.right + 8 <= a.left || a.bottom <= b.top + 2 || b.bottom <= a.top + 2;
      const edge = band.getBoundingClientRect().right - parseFloat(getComputedStyle(band.querySelector("summary")!).paddingRight);
      return { inside: status.right <= edge + 1, clearOfName: apart(status, name), clearOfNumber: apart(status, no) };
    });
    expect(found, `${width}px`).toEqual({ inside: true, clearOfName: true, clearOfNumber: true });
  }
});

test("/join draws with no console error or CSP violation", async ({ page }) => {
  const problems = await watch(page);
  await open(page, "/join");
  expect(problems).toEqual([]);
});

// The directory is for members: the visitor's page says so and names only a member who said yes (none, on this server).
test("/directory signed out is the visitor's page at every width, with no console error, CSP violation or sideways scroll", async ({ page }) => {
  const problems = await watch(page);
  for (const width of [1440, 834, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/directory");
    await expect(page).toHaveURL(/\/directory$/);
    await expect(page.getByRole("heading", { level: 2, name: "The directory is for members" })).toBeVisible();
    await expect(page.locator(".air-top, .dir-people, .dmap")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width}px`).toBeLessThanOrEqual(0);
  }
  await page.getByRole("link", { name: "Log in to see the full list and the map" }).click();
  await expect(page).toHaveURL(/\/auth\?next=(%2F|\/)directory$/);
  expect(problems).toEqual([]);
});

test("the month view draws its chips one line high in 11px type (C-7), with no console error or CSP violation", async ({ page }) => {
  const problems = await watch(page);
  // /events is a program and a past list now; the month grid lives on the members' /calendar, signed in as the sign-in
  // test is (an account not yet approved reads the public calendar there).
  const answer = await page.context().request.post(`${server.origin}/api/auth/sign-in/email`, { headers: { origin: APP_ORIGIN }, data: { email: EMAIL, password: PASSWORD } });
  expect(answer.ok(), await answer.text()).toBe(true);
  await open(page, `/calendar?month=${cal.month}`);
  const chip = page.locator(".twc-cal .twc-e").first();
  await expect(chip).toBeVisible();
  const style = await chip.evaluate((el) => {
    const s = getComputedStyle(el);
    const title = getComputedStyle(el.querySelector(".twc-e__title")!);
    return { fontSize: s.fontSize, fontWeight: s.fontWeight, display: s.display, overflow: s.overflow, wrap: title.whiteSpace, cut: title.textOverflow };
  });
  expect(style).toEqual({ fontSize: "11px", fontWeight: "600", display: "flex", overflow: "hidden", wrap: "nowrap", cut: "ellipsis" });
  // The stand-in Cal's first event has a title too long for a day: still one 16px line and its 3px paddings.
  const box = (await chip.boundingBox())!;
  expect(Math.round(box.height)).toBe(22);
  expect(await chip.getAttribute("title")).toMatch(/Supper club with a title long enough to be cut short on its chip$/);
  // Chrome's own name for the day holds what it shows: the date and count in words, then the chips (UX audit NEW-2, axe
  // label-content-name-mismatch), and no day carries "+0 more".
  const day = chip.locator("xpath=ancestor::td[@role='gridcell']");
  expect(await day.getAttribute("aria-label")).toBeNull();
  await expect(day).toHaveAccessibleName(/^\w+day, \w+ \d+, \d+ events? .*Supper club with a title long enough/);
  expect(await page.locator(".twc-cal").textContent()).not.toContain("+0 more");
  expect(problems).toEqual([]);
});

test("signing in on /auth reaches /account with no console error or CSP violation", async ({ page }) => {
  const problems = await watch(page);
  // The server's APP_URL is https://built.test (production refuses any other kind) and Better Auth trusts only that
  // origin, while Chrome always sends the page's own: so the sign-in call is made from here with that Origin, and its
  // answer, cookies included, handed to the page as if the browser had made it.
  await page.route("**/api/auth/**", async (route) => {
    if (route.request().method() === "GET") return route.continue();
    await route.fulfill({ response: await route.fetch({ headers: { ...route.request().headers(), origin: APP_ORIGIN } }) });
  });
  await open(page, "/auth");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page).toHaveURL(/\/account$/, { timeout: 15_000 });
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(problems).toEqual([]);
});

// UX audit NEW-3, the production re-check: a screen-tall main under the header put a short page's footer 72px below the
// fold, under 730px of ground, and the page scrolled 576px for nothing. The frame alone fills the window now
// (twc-app.css): on a short page the footer's foot meets the window's and nothing scrolls; a phone's footer, taller than
// its screen, follows the content. Measured on the computed layout, which a stylesheet test can't read.
test("a member page's foot (the Star dictionary and the footer) follows the content, or meets a tall window's foot (NEW-3)", async ({ page }) => {
  const problems = await watch(page);
  // Signed in as the sign-in test is, with the app's Origin; this account isn't approved, so these are locked slots.
  const answer = await page.context().request.post(`${server.origin}/api/auth/sign-in/email`, { headers: { origin: APP_ORIGIN }, data: { email: EMAIL, password: PASSWORD } });
  expect(answer.ok(), await answer.text()).toBe(true);
  for (const [width, height] of [[1440, 2400], [1440, 900], [834, 1194], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    for (const path of ["/directory", "/zoom"]) {
      await open(page, path);
      await expect(page.locator(".air > footer.twc-footer")).toBeVisible();
      const at = await page.evaluate(() => {
        const footer = document.querySelector(".air > footer.twc-footer")!.getBoundingClientRect();
        // The Star dictionary stands on the footer on every member page (owner's request, 2026-12-18): the two are the page's foot.
        const dict = document.querySelector(".air > .twc-dict")!.getBoundingClientRect();
        const main = document.querySelector("main")!.getBoundingClientRect();
        return {
          top: dict.top + scrollY, height: footer.bottom - dict.top, page: document.documentElement.scrollHeight, wrapper: getComputedStyle(document.querySelector(".twc-page")!).minHeight,
          content: main.top + scrollY + [...document.querySelector("main")!.children].reduce((end, el) => Math.max(end, el.getBoundingClientRect().bottom - main.top), 0),
        };
      });
      const where = `${path} at ${width}px`;
      // Her account button ends the header, level with the bell: another rule for its class once moved it (2026-12-19).
      const top = await page.evaluate(() => {
        const of = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const [header, bell, me] = [of(".air-top"), of(".air-bell"), of(".air-top .air-me")];
        return { end: header.right - parseFloat(getComputedStyle(document.querySelector(".air-top")!).paddingRight) - me.right, level: (bell.top + bell.bottom) / 2 - (me.top + me.bottom) / 2 };
      });
      expect(Math.abs(top.end), `${where}: the account button ends the header`).toBeLessThanOrEqual(1);
      expect(Math.abs(top.level), `${where}: the account button is level with the bell`).toBeLessThanOrEqual(1);
      // Within a pixel: scrollHeight is whole pixels, the boxes fractional.
      const near = (actual: number, expected: number, what: string) => expect(Math.abs(actual - expected), `${where}: ${what} (${actual} vs ${expected})`).toBeLessThanOrEqual(1);
      near(at.page, at.top + at.height, "the page ends with its foot");
      // The frame alone sets the height (100dvh); the page's 100vh, taller behind a phone's browser bars, stands down.
      expect(at.wrapper, `${where}: the page wrapper leaves the height to the frame`).toBe("0px");
      if (at.content + at.height <= height) near(at.page, height, "a short page is the window's height");
      else near(at.top, Math.max(at.content, height - at.height), "a tall foot follows the content");
    }
  }
  expect(problems).toEqual([]);
});

test("the watch itself catches an inline script the policy blocks and an uncaught error", async ({ page }) => {
  const problems = await watch(page);
  await open(page, "/join");
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "window.__ran = true";
    document.body.append(script);
    setTimeout(() => { throw new Error("browser-pass self-check"); });
  });
  await expect.poll(() => problems.join("\n")).toMatch(/csp: script-src[\s\S]*uncaught: browser-pass self-check|uncaught: browser-pass self-check[\s\S]*csp: script-src/);
  expect(await page.evaluate(() => (window as unknown as { __ran?: boolean }).__ran)).toBeUndefined();
});

// The lower sections stand at a made-up height until the page is idle (twc-sections.css): a link to one, and Back, must
// still land where they should.
test("on a phone /#letter opens on the sign-up card, and Back returns to the link that was tapped", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/#letter");
  await expect.poll(() => page.locator("#letter").evaluate((el) => Math.round(el.getBoundingClientRect().top))).toBeGreaterThanOrEqual(0);
  await expect.poll(() => page.locator("#letter").evaluate((el) => Math.round(el.getBoundingClientRect().top))).toBeLessThan(200);

  // She scrolls away from it: a reload, and Back to it from another page, keep her place.
  await expect(page.locator("html[data-drawn]")).toHaveCount(1);
  await page.mouse.wheel(0, 1);
  await page.evaluate(() => window.scrollTo({ top: 900, behavior: "instant" }));
  const off = () => page.evaluate(() => Math.abs(window.scrollY - 900));
  await page.reload();
  await expect(page.locator("html[data-drawn]")).toHaveCount(1);
  await expect.poll(off).toBeLessThan(5);
  await open(page, "/about");
  await page.goBack();
  await expect(page).toHaveURL(/#letter$/);
  await expect.poll(off).toBeLessThan(5);

  await open(page, "/about");
  await expect(page.locator("html[data-drawn]")).toHaveCount(1);
  const link = page.locator(".twc-footer").getByRole("link", { name: "Fellowship" });
  await link.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  const before = await link.evaluate((el) => el.getBoundingClientRect().top);
  await link.click();
  await expect(page).toHaveURL(/\/fellowship$/);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/about$/);
  await expect.poll(async () => Math.abs((await link.evaluate((el) => el.getBoundingClientRect().top)) - before)).toBeLessThan(5);
});
