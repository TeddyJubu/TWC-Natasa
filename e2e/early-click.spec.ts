// A header link clicked with real input right after a page loads navigates (TWCN-8's regression pass, item 1: on the
// live site a click within ~0.3 s of load did nothing, 6 of 6 at 100 ms). Real mouse input (a move, a press, a
// release) on purpose: a script's a.click() took another path there and always worked. It starts the build in dist/
// itself (`bun run build` first); with E2E_BASE_URL (and E2E_PIN_COOKIE behind the PIN) it runs against a deployment.
import { expect, test } from "@playwright/test";
import { startBuiltServer, type BuiltServer } from "../test-built/harness";

const { E2E_BASE_URL, E2E_PIN_COOKIE } = process.env;
let server: BuiltServer | undefined;
let origin = E2E_BASE_URL ?? "";
test.beforeAll(async () => {
  if (E2E_BASE_URL) return;
  server = await startBuiltServer();
  origin = server.origin;
});
test.afterAll(async () => { await server?.stop(); });

for (const [from, to, name] of [["/membership", "/events", "Events"], ["/", "/membership", "Membership"]] as const) {
  for (const delay of [0, 100, 300]) {
    test(`${from} → ${to}, clicked ${delay} ms after load`, async ({ page, context }) => {
      if (E2E_PIN_COOKIE) await context.addCookies([{ name: "twc_pin", value: E2E_PIN_COOKIE, url: origin }]);
      await page.goto(`${origin}${from}`, { waitUntil: "load" });
      const heading = await page.getByRole("heading", { level: 1 }).first().textContent();
      if (delay) await page.waitForTimeout(delay);
      const box = await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true }).boundingBox();
      await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await expect(page).toHaveURL(new RegExp(`${to}$`), { timeout: 5000 });
      await expect(page.getByRole("heading", { level: 1 }).first()).not.toHaveText(heading ?? "", { timeout: 8000 });
    });
  }
}
