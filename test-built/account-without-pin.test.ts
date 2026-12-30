// A member's own page and her membership without the preview PIN (the user's decision, 2026-12-30), over HTTP on the
// built server: the two pages open with nothing of hers in them, every function they call refuses whoever is not signed
// in, a signed-in member reads her own, and the rest of the member site still asks for the PIN.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hashPassword } from "better-auth/crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_ORIGIN, startBuiltServer, type BuiltServer } from "./harness";

const ID = "22222222-2222-4222-8222-222222222222";
const EMAIL = "zinnia@example.test";
const PASSWORD = "a long account-page password";
const FN = { "Sec-Fetch-Site": "same-origin", "x-tsr-serverFn": "true", Accept: "application/json" };
/** Start's own wire form of `{ data: {} }`. */
const EMPTY = JSON.stringify({ t: { t: 10, i: 0, p: { k: ["data"], v: [{ t: 10, i: 1, p: { k: [], v: [] }, o: 0 }] }, o: 0 }, f: 63, m: [] });
/** The list the gate and the build read, by name (this suite imports nothing from src/). */
const NAMES = (() => {
  const source = readFileSync(new URL("../src/server/pin-open.ts", import.meta.url), "utf8");
  const from = source.indexOf("ACCOUNT_FNS = [");
  return [...source.slice(from, source.indexOf("];", from)).matchAll(/--(\w+)"/g)].map((m) => m[1]!);
})();

let server: BuiltServer;
let cookie = "";
const get = (path: string, headers: Record<string, string> = {}) => fetch(server.origin + path, { redirect: "manual", headers });
/** Calls a function the way its method allows: a read first, a write where the server says it is one. */
async function call(name: string, headers: Record<string, string> = {}) {
  const read = await get(`/_serverFn/open-${name}?payload=${encodeURIComponent(EMPTY)}`, { ...FN, ...headers });
  if (read.status !== 405) return { status: read.status, text: await read.text() };
  const write = await fetch(`${server.origin}/_serverFn/open-${name}`, { method: "POST", headers: { ...FN, ...headers, "Content-Type": "application/json" }, body: EMPTY });
  return { status: write.status, text: await write.text() };
}

beforeAll(async () => {
  server = await startBuiltServer({ withPin: true });
  const db = new DatabaseSync(join(server.dataDir, "twc.db"));
  db.exec("pragma busy_timeout = 5000");
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Zinnia Holt', ?, 1, '2026-01-01', '2026-01-01')`).run(ID, EMAIL);
  db.prepare(`insert into account (id, accountId, providerId, userId, password, createdAt, updatedAt) values ('a1', ?, 'credential', ?, ?, '2026-01-01', '2026-01-01')`).run(ID, ID, await hashPassword(PASSWORD));
  db.prepare("update profiles set status = 'approved', full_name = 'Zinnia Holt' where id = ?").run(ID);
  db.close();
  const signedIn = await fetch(`${server.origin}/api/auth/sign-in/email`, { method: "POST", headers: { "Content-Type": "application/json", Origin: APP_ORIGIN }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) });
  expect(signedIn.status, await signedIn.clone().text()).toBe(200);
  cookie = signedIn.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
});
afterAll(() => server?.stop());

describe("/account and /account/billing without the PIN", () => {
  it.each(["/account", "/account/billing"])("%s opens, private and unindexed, with nothing of hers in the page, signed in or not", async (path) => {
    for (const headers of [{}, { Cookie: cookie }] as Record<string, string>[]) {
      const page = await get(path, headers);
      expect(page.status).toBe(200);
      expect(page.headers.get("cache-control")).toBe("private, no-store");
      expect(page.headers.get("x-robots-tag")).toContain("noindex");
      const html = await page.text();
      expect(html).not.toMatch(/Zinnia|zinnia@/);
      // Her links to the pages behind the PIN load from the server, so the gate answers them.
      expect(html).toContain("pinless:!0");
    }
  });

  it("every function the two call refuses whoever is not signed in, or says there is nobody", async () => {
    expect(NAMES.length).toBeGreaterThan(40);
    const answered: string[] = [];
    for (const name of NAMES) {
      const { status, text } = await call(name);
      expect(status, name).toBe(200);
      if (text.includes('"UNAUTHENTICATED"')) continue;
      answered.push(name);
      // saveMarketItemFn reads which kind of listing it is first, which decides the plan it asks for.
      if (name === "saveMarketItemFn") expect(text).toContain('"BAD_REQUEST"');
      // `{ result: null }`: no session, no unread count, no profile.
      else if (["sessionFn", "messagesUnreadFn", "lexiconProfileFn"].includes(name)) expect(text, name).toBe('{"t":10,"i":0,"p":{"k":["result"],"v":[{"t":2,"s":0}]},"o":0}');
    }
    expect(answered.sort()).toEqual(["lexiconProfileFn", "messagesUnreadFn", "neighborhoodsFn", "saveMarketItemFn", "sessionFn", "viewerFn"]);
  });

  it("an upload and a draft are refused unread to whoever is not signed in", async () => {
    // This server has no writing help set up, so its route is not found for anyone; the gate let both through.
    for (const [path, status] of [["/api/images", 401], ["/api/lexicon/help", 404]] as const) {
      const answer = await fetch(server.origin + path, { method: "POST", headers: { Origin: APP_ORIGIN, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json" }, body: "{}" });
      expect([answer.status, answer.headers.get("x-twc-gate")], path).toEqual([status, null]);
    }
  });

  it("a signed-in member reads her own profile and membership", async () => {
    expect((await call("ownProfileFn", { Cookie: cookie })).text).toContain("Zinnia Holt");
    expect((await call("billingFn", { Cookie: cookie })).text).toContain('"result"');
  });

  it("the rest of the member site still asks for the PIN, signed in or not", async () => {
    for (const headers of [{}, { Cookie: cookie }] as Record<string, string>[]) {
      for (const path of ["/account/notifications", "/feed", "/rooms", "/directory", "/calendar", "/messages", "/membership", "/admin", "/media/roster/nobody.webp"]) {
        const page = await get(path, headers);
        expect(page.status, path).toBe(401);
        expect(await page.text(), path).toContain("Private preview");
      }
      expect((await get("/_serverFn/open-directoryFn", { ...FN, ...headers })).status).toBe(401);
    }
    // A member's photo she has not made public: not found, never shown.
    expect((await get(`/media/avatars/${ID}/avatar.jpg`)).status).toBe(404);
  });
});
