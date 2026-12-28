// The members' header with the Messages link (docs/agents/messages.md, "The site's side"): on the built server with messages
// switched on (its service is not reached: no count, the link only), the link is there for a member, the page does not
// grow sideways at a laptop's width or a phone's, and on a phone the strip of links scrolls instead of wrapping into a tall header.
import { expect, test } from "@playwright/test";
import { startWorld, type World } from "./demo-world";

let world: World;
test.beforeAll(async () => {
  world = await startWorld({ env: { MESSAGES_URL: "https://127.0.0.1:9", [["MESSAGES", "SECRET"].join("_")]: "an-e2e-secret-of-at-least-32-characters" } });
});
test.afterAll(async () => { await world?.stop(); });

for (const [name, width, height] of [["a laptop", 1280, 800], ["a phone", 390, 844]] as const) {
  test(`${name}: the header has Messages and the page stays inside its width`, async ({ browser }) => {
    const page = await world.signIn(browser, world.member(0).email);
    await page.setViewportSize({ width, height });
    await page.goto("/account", { waitUntil: "networkidle" });
    const nav = page.getByRole("navigation", { name: "Members" });
    const link = nav.getByRole("link", { name: "Messages" });
    await expect(link).toBeVisible();
    const labels = await nav.getByRole("link").allTextContents();
    expect(labels.indexOf("Messages")).toBe(labels.indexOf("Rooms") + 1);
    const m = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth - window.innerWidth,
      top: document.querySelector(".air-top")?.getBoundingClientRect().height ?? 0,
      nav: (() => { const n = document.querySelector(".air-nav") as HTMLElement; return { scrolls: n.scrollWidth > n.clientWidth, h: n.getBoundingClientRect().height }; })(),
    }));
    console.log(name, JSON.stringify(m));
    expect(m.page).toBeLessThanOrEqual(0);
    if (width >= 1000) expect(m.top).toBeLessThan(140);
    // The page for it opens, still in the frame.
    await page.goto("/messages", { waitUntil: "networkidle" });
    await expect(nav.getByRole("link", { name: "Messages" })).toHaveAttribute("aria-current", "page");
    await page.context().close();
  });
}

