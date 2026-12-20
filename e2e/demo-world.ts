// The member flows' world (e2e/member-flows.spec.ts): the built server against the stand-in Cal, its scratch database
// seeded with the demo community (src/server/demo-seed.ts, the preview's own seed, with a one-pixel photo pool instead
// of downloads), and a signed-in browser page per member. Nothing is fetched from anywhere but the two local servers.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hashPassword } from "better-auth/crypto";
import type { Browser, Page } from "@playwright/test";
import { APP_ORIGIN, startBuiltServer, type BuiltServer } from "../test-built/harness";
import { sendOrigin } from "../scripts/live-check.ts";
import { startFakeCal, type FakeCal } from "./fake-cal";
import { startFakeStripe, type FakeStripe, type FakeStripeOptions } from "./fake-stripe";

export const PASSWORD = "a long member-flows password";
/** The stand-in Cal's event that takes a member's guest (a Coffee Connection), for Bring a guest. */
export const COFFEE_EVENT = "coffee-connection";
/** A 1×1 PNG: the feed photos and portraits the seed would otherwise download. */
const PIXEL = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));

export type Member = { id: string; email: string; name: string; first: string; slug: string; catalogue: number };
export type World = {
  server: BuiltServer;
  cal: FakeCal;
  /** The stand-in Stripe, posting its events to the server's webhook: only with `payments`. */
  stripe?: FakeStripe;
  /** Runs SQL on the server's database (test setup only: tiers, roles, the admin's second factor). */
  sql: (query: string, ...params: (string | number | null)[]) => unknown[];
  member: (index: number) => Member;
  /** A browser page signed in as `email`, sending the app's Origin on its writes as the live check does. */
  signIn: (browser: Browser, email: string, opts?: { admin?: boolean }) => Promise<Page>;
  /** A browser context with nobody signed in, sending the app's Origin and opening the site's public links on the server. */
  newContext: (browser: Browser) => Promise<import("@playwright/test").BrowserContext>;
  stop: () => Promise<void>;
};

/**
 * `payments` turns membership payments and tickets on against the stand-in Stripe. The server then runs outside
 * production (NODE_ENV=development), the one way it accepts a stand-in's address and a test key (src/server/secret.ts
 * refuses both in production), and prints its emails to its log instead of sending them. `mail` has the server send
 * its email to a file instead (test-built/capture-mail.mjs), read with `server.mails()`.
 */
export async function startWorld({ payments = false, mail = false, beehiiv, events = [], env = {} }: {
  payments?: boolean; mail?: boolean;
  /** A stand-in Beehiiv's origin, for the newsletter sign-up. */
  beehiiv?: string;
  /** More stand-in Cal events (e.g. a full one, with `capacity`), `hours` after three days from now at 11 pm UTC; `going` people already coming. */
  events?: { uid: string; title: string; hours: number; capacity?: number; going?: number }[];
  /** More server settings. */
  env?: Record<string, string>;
} = {}): Promise<World> {
  const cal = await startFakeCal(Date.now(), [{ uid: COFFEE_EVENT, title: "Coffee Connection", hours: 2 }, ...events]);
  const stripeOptions: FakeStripeOptions = { site: APP_ORIGIN };
  const stripe = payments ? await startFakeStripe(stripeOptions) : undefined;
  const names = (...rest: string[]) => ["MEMBERSHIP", "STRIPE", ...rest].join("_");
  const server = await startBuiltServer({
    cal: cal.origin,
    mail,
    beehiiv,
    env: { CAL_WEB_URL: cal.origin, ...env, ...(stripe ? Object.fromEntries([
      ["NODE_ENV", "development"], ["PAYMENTS_ENABLED", "true"],
      [names("SECRET", "KEY"), stripe.key], [names("WEBHOOK", "SECRET"), stripe.webhookSecret], [names("API", "URL"), stripe.origin],
    ]) : {}) },
  });
  stripeOptions.webhookUrl = `${server.origin}/api/stripe/webhook`;
  process.env.DATA_DIR = server.dataDir;
  const [{ openDb }, demo] = await Promise.all([import("../src/server/db.ts"), import("../src/server/demo-seed.ts")]);
  const db = openDb(join(server.dataDir, "twc.db"));
  const fixtures = JSON.parse(readFileSync(new URL("../scripts/fixtures/demo-seed.json", import.meta.url), "utf8"));
  const hoods = (db.prepare("select name from neighborhoods where active = 1 order by sort_order").all() as { name: string }[]).map((r) => r.name);
  const plan = demo.planDemo(fixtures, hoods, Date.now());
  demo.seedDemo(db, plan, { portraits: [], photos: [{ id: 1, author: "Test", bytes: PIXEL }] }, await hashPassword(PASSWORD));
  const sql = (query: string, ...params: (string | number | null)[]) => db.prepare(query).all(...params);
  const member = (index: number): Member => {
    const email = demo.demoEmail(index);
    const row = sql(`select u.id, u.name, p.catalogue_number as catalogue from "user" u join profiles p on p.id = u.id where u.email = ?`, email)[0] as
      { id: string; name: string; catalogue: number };
    const first = row.name.split(" ")[0]!;
    return { id: row.id, email, name: row.name, first, catalogue: row.catalogue, slug: `${row.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${row.catalogue}` };
  };
  // Links to the site's public address (Stripe's return pages, emailed links) open on the server.
  const newContext = async (browser: Browser) => {
    const context = await browser.newContext({ baseURL: server.origin });
    await sendOrigin(context, new URL(server.origin), APP_ORIGIN);
    await context.route(`${APP_ORIGIN}/**`, (route) => route.fulfill({ status: 302, headers: { location: route.request().url().replace(APP_ORIGIN, server.origin) } }));
    return context;
  };
  const signIn = async (browser: Browser, email: string, { admin = false } = {}) => {
    const context = await newContext(browser);
    const page = await context.newPage();
    const answer = await context.request.post("/api/auth/sign-in/email", { headers: { origin: APP_ORIGIN }, data: { email, password: PASSWORD } });
    if (!answer.ok()) throw new Error(`Signing in as ${email}: ${answer.status()} ${await answer.text()}`);
    // An admin's pages need a second factor; its codes go nowhere here, so the session is marked as the verify step would.
    if (admin) sql(`update session set secondFactor = 1 where userId = (select id from "user" where email = ?)`, email);
    return page;
  };
  return {
    server, cal, stripe, sql, member, signIn, newContext,
    stop: async () => { db.close(); await server.stop(); await cal.stop(); await stripe?.stop(); },
  };
}
