// A header link clicked with real input right after a page loads navigates (TWCN-8's regression pass, item 1: on the
// live site a click within ~0.3 s of load did nothing, 6 of 6 at 100 ms). Real mouse input (a move, a press, a
// release) on purpose: a script's a.click() took another path there and always worked.
//
// Against a deployment (docs/LAUNCH.md, "After every deploy"): BASE_URL, and while the preview PIN is on the twc_pin
// cookie as PIN_COOKIE_VALUE (PIN_COOKIE_NAME if it is ever renamed), the same settings as scripts/live-check.ts; the
// older E2E_BASE_URL and E2E_PIN_COOKIE still work. It only reads pages. Without BASE_URL it starts the build in dist/
// itself (`bun run build` first) behind a PIN of its own and takes the cookie the PIN form gives, so the local run
// goes through the same cookie as a deployed one.
import { expect, test } from "@playwright/test";
import { startBuiltServer, type BuiltServer } from "../test-built/harness";

const env = process.env;
const deployed = env.BASE_URL || env.E2E_BASE_URL;
let cookie = { name: env.PIN_COOKIE_NAME || "twc_pin", value: env.PIN_COOKIE_VALUE || env.E2E_PIN_COOKIE || "" };
let server: BuiltServer | undefined;
let origin = deployed ? new URL(deployed).origin : "";
test.beforeAll(async () => {
  if (deployed) return;
  server = await startBuiltServer({ withPin: true });
  origin = server.origin;
  const gate = await fetch(`${origin}/__pin`, { method: "POST", redirect: "manual", body: new URLSearchParams({ pin: server.pin!, next: "/" }) });
  const set = gate.headers.getSetCookie().find((c) => c.startsWith(`${cookie.name}=`));
  if (!set) throw new Error(`The PIN form gave no ${cookie.name} cookie (${gate.status}).`);
  cookie = { ...cookie, value: set.split(";")[0]!.slice(cookie.name.length + 1) };
});
test.afterAll(async () => { await server?.stop(); });

for (const [from, to, name] of [["/membership", "/events", "Events"], ["/", "/membership", "Membership"]] as const) {
  for (const delay of [0, 100, 300]) {
    test(`${from} → ${to}, clicked ${delay} ms after load`, async ({ page, context }) => {
      if (cookie.value) await context.addCookies([{ ...cookie, url: origin }]);
      const answer = await page.goto(`${origin}${from}`, { waitUntil: "load" });
      expect(answer?.status(), `${from}: still the PIN page? Set PIN_COOKIE_VALUE.`).toBe(200);
      const heading = await page.getByRole("heading", { level: 1 }).first().textContent();
      if (delay) await page.waitForTimeout(delay);
      const box = await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true }).boundingBox();
      await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await expect(page).toHaveURL(new RegExp(`${to}$`), { timeout: 5000 });
      await expect(page.getByRole("heading", { level: 1 }).first()).not.toHaveText(heading ?? "", { timeout: 8000 });
    });
  }
}
