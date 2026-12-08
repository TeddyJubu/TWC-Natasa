// scripts/stripe-setup.ts (TWCN-18): docs/STRIPE-SETUP.md steps 2 to 6 through Stripe's API, against the stand-in. An
// account it sets up passes the contract check, a second run changes nothing, and it never prints a key or a secret.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startFakeStripe, type FakeStripe } from "../../../e2e/fake-stripe";
import { PORTAL_CONFIG_VERSION, STRIPE_VERSION } from "@/server/stripe.server";
import { checkStripeAccount } from "./contract.server";
import { PLAN_KEYS } from "./plans";
import { WEBHOOK_EVENTS } from "./stripe-account";
import { applyStripeSetup, descriptorProblem, planStripeSetup, type SetupStep } from "./stripe-setup.server";

const SETUP = ["MEMBERSHIP", "STRIPE", "SETUP", "KEY"].join("_");
const CONTRACT = ["MEMBERSHIP", "STRIPE", "CONTRACT", "KEY"].join("_");
const SITE = "https://club.test";
let fake: FakeStripe;
let scratch: string;
const plan = () => planStripeSetup(fake.key, SITE, fake.origin);
const summary = (steps: SetupStep[]) => steps.map((s) => `${s.action} ${s.what}`);
const writes = () => fake.requests.filter((r) => r.method !== "GET");
const contractFailures = async () => (await checkStripeAccount(fake.key, SITE, fake.origin)).filter((r) => !r.ok).map((r) => `${r.check}: ${r.detail}`);

beforeEach(() => { scratch = mkdtempSync(join(tmpdir(), "stripe-setup-")); });
afterEach(async () => {
  await fake.stop();
  rmSync(scratch, { recursive: true, force: true });
});

describe("planStripeSetup and applyStripeSetup", () => {
  it("sets up a new sandbox so the contract check passes, and a second run changes nothing", async () => {
    fake = await startFakeStripe({ site: SITE, account: "blank" });
    expect((await contractFailures()).length).toBeGreaterThan(0);
    const steps = await plan();
    expect(summary(steps)).toEqual([
      "create product Member", "create product Business", "create product Nonprofit", "create product Founder Business",
      ...PLAN_KEYS.map((p) => `create price ${p}`),
      "create coupon first_year_2027", "update customer portal", "create webhook endpoint", "ok statement descriptor",
    ]);
    expect(steps.find((s) => s.what === "customer portal")?.detail).toBe(`customer_update off; subscription_cancel off; return URL ${SITE}/account/billing`);
    expect(writes()).toEqual([]);

    const secrets: string[] = [];
    const outcomes = await applyStripeSetup(steps, "run1", (s) => secrets.push(s));
    expect(outcomes.every((o) => o.ok)).toBe(true);
    expect(outcomes).toHaveLength(14);
    expect(secrets).toHaveLength(1);
    expect(secrets[0]).toMatch(/^whsec_/);
    expect(await contractFailures()).toEqual([]);
    const hook = [...fake.objects.values()].find((o) => o.object === "webhook_endpoint")!;
    expect(hook).toMatchObject({ url: `${SITE}/api/stripe/webhook`, api_version: STRIPE_VERSION, enabled_events: [...WEBHOOK_EVENTS] });
    expect(fake.requests.filter((r) => !r.path.startsWith("/v1/billing_portal/")).every((r) => r.version === STRIPE_VERSION)).toBe(true);
    expect(fake.requests.filter((r) => r.path.startsWith("/v1/billing_portal/")).every((r) => r.version === PORTAL_CONFIG_VERSION)).toBe(true);
    expect(new Set(writes().map((w) => w.path)).size).toBeGreaterThan(1);

    const sent = writes().length;
    const again = await plan();
    expect(again.every((s) => s.action === "ok")).toBe(true);
    expect(await applyStripeSetup(again, "run2", () => { throw new Error("no second secret"); })).toEqual([]);
    expect(writes()).toHaveLength(sent);
  });

  it("puts right what the API can change on an account set up by hand, and leaves the rest alone", async () => {
    fake = await startFakeStripe({ site: SITE });
    Object.assign(fake.objects.get("price_member_monthly")!, { metadata: {} });
    Object.assign(fake.objects.get("price_business_yearly")!, { active: false });
    const hook = fake.objects.get("we_club")!;
    Object.assign(hook, { status: "disabled", enabled_events: (hook.enabled_events as string[]).filter((e) => e !== "charge.refunded") });
    const portal = fake.objects.get("bpc_club")!;
    Object.assign(portal, { features: { ...(portal.features as object), subscription_pause: { enabled: true } } });
    const steps = await plan();
    expect(steps.filter((s) => s.action !== "ok").map((s) => `${s.action} ${s.what}: ${s.detail}`)).toEqual([
      "update price member_monthly: metadata plan = member_monthly",
      "update price business_yearly: $450 a year: reactivate the archived price",
      "update customer portal: subscription_pause off",
      "update webhook endpoint: events: exactly the 15 of step 5; enable it",
    ]);
    expect((await applyStripeSetup(steps, "run", () => {})).map((o) => o.ok)).toEqual([true, true, true, true]);
    expect(await contractFailures()).toEqual([]);
    expect(hook.id).toBe("we_club");
  });

  it("moves a lookup key off an archived price at the wrong amount onto a new one", async () => {
    fake = await startFakeStripe({ site: SITE });
    Object.assign(fake.objects.get("price_nonprofit_yearly")!, { active: false, unit_amount: 20000 });
    const steps = await plan();
    expect(summary(steps.filter((s) => s.action !== "ok"))).toEqual(["create product Nonprofit", "create price nonprofit_yearly"]);
    await applyStripeSetup(steps, "run", () => {});
    expect(await contractFailures()).toEqual([]);
    expect(fake.objects.get("price_nonprofit_yearly")?.lookup_key).toBeNull();
  });

  it("refuses to write anything while something the API can't change is wrong", async () => {
    fake = await startFakeStripe({ site: SITE });
    Object.assign(fake.objects.get("price_member_yearly")!, { unit_amount: 20000 });
    Object.assign(fake.objects.get("first_year_2027")!, { duration: "forever" });
    Object.assign(fake.objects.get("we_club")!, { api_version: "2026-11-18.endive" });
    const steps = await plan();
    expect(steps.filter((s) => s.action === "conflict").map((s) => s.what)).toEqual(["price member_yearly", "coupon first_year_2027", "webhook endpoint"]);
    expect(steps.find((s) => s.what === "price member_yearly")?.detail).toMatch(/^amount \$200, should be \$250\. A price can't be changed/);
    await expect(applyStripeSetup(steps, "run", () => {})).rejects.toThrow(/conflict/);
    expect(writes()).toEqual([]);
  });

  it("asks for the Dashboard when the portal has no default configuration yet", async () => {
    fake = await startFakeStripe({ site: SITE, account: "blank" });
    fake.objects.delete("bpc_club");
    const portal = (await plan()).find((s) => s.what === "customer portal");
    expect(portal).toMatchObject({ action: "by hand" });
    expect(portal?.run).toBeUndefined();
  });

  it("writes nothing when part of the account can't be read", async () => {
    fake = await startFakeStripe({ site: SITE, account: "blank" });
    fake.failNext(503);
    const steps = await plan();
    expect(steps.filter((s) => s.action === "error").map((s) => s.detail)).toEqual(PLAN_KEYS.map(() => "couldn't read prices (unavailable)"));
    await expect(applyStripeSetup(steps, "run", () => {})).rejects.toThrow(/unread/);
    expect(writes()).toEqual([]);
  });

  it("checks the statement descriptor it can't set, without holding the rest up", async () => {
    fake = await startFakeStripe({ site: SITE });
    Object.assign(fake.objects.get("acct_club")!, { settings: { payments: { statement_descriptor: "WOMENS COLLECTIVE" } } });
    expect((await plan()).filter((s) => s.action !== "ok")).toEqual([expect.objectContaining({
      action: "by hand", what: "statement descriptor", optional: true,
      detail: 'it is "WOMENS COLLECTIVE": in Settings → Business → Public details: set the statement descriptor to "TWC CLUB"',
    })]);
    expect((await planStripeSetup(fake.key, SITE, fake.origin, "WOMENS COL")).find((s) => s.what === "statement descriptor")?.detail).toMatch(/to "WOMENS COL"$/);
    fake.objects.delete("acct_club");
    expect((await plan()).find((s) => s.what === "statement descriptor")).toMatchObject({ action: "by hand", optional: true, detail: expect.stringMatching(/^couldn't read the account \(auth\)/) });
    expect(descriptorProblem("TWC CLUB")).toBeNull();
    expect(descriptorProblem("WOMENS COLLECTIVE")).toBe("must be 5 to 10 characters");
    expect(descriptorProblem("12345")).toBe("needs at least one letter");
    expect(descriptorProblem("TWC*CLUB")).toMatch(/^may hold only/);
    expect(descriptorProblem("TWC: CLUB")).toBeNull();
    expect(descriptorProblem("TWC CLÜB")).toMatch(/^may hold only/);
  });

  it("stops at the first write Stripe refuses", async () => {
    fake = await startFakeStripe({ site: SITE, account: "blank" });
    const steps = await plan();
    fake.failNext(500);
    expect(await applyStripeSetup(steps, "run", () => {})).toEqual([{ step: steps[0], ok: false, code: "unavailable" }]);
  });
});

describe("scripts/stripe-setup.ts", () => {
  const run = (extra: Record<string, string>, args: string[] = []) => promisify(execFile)("bun", ["scripts/stripe-setup.ts", ...args], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, MEMBERSHIP_STRIPE_API_URL: fake.origin, ...extra },
  }).then(({ stdout }) => ({ code: 0, out: stdout }), (e: { code: number; stdout: string; stderr: string }) => ({ code: e.code, out: e.stdout + e.stderr }));
  const contract = () => promisify(execFile)("bun", ["scripts/stripe-contract.ts"], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, MEMBERSHIP_STRIPE_API_URL: fake.origin, [CONTRACT]: fake.key, APP_URL: SITE },
  }).then(({ stdout }) => ({ code: 0, out: stdout }), (e: { code: number; stdout: string }) => ({ code: e.code, out: e.stdout }));

  it("prints the plan on a dry run and changes nothing", async () => {
    fake = await startFakeStripe({ site: SITE, account: "blank" });
    const dry = await run({ [SETUP]: fake.key, APP_URL: SITE }, ["--dry-run"]);
    expect(dry.code).toBe(0);
    expect(dry.out).toContain("Stripe setup for https://club.test (sandbox), dry run");
    expect(dry.out).toMatch(/^create {4}price member_yearly +\$250 a year on Member$/m);
    expect(dry.out).toContain("Dry run: nothing was changed. 14 changes to make.");
    expect(dry.out).toContain("Smart Retries on");
    expect(dry.out).not.toContain(fake.key);
    expect(writes()).toEqual([]);
  });

  it("sets the account up with the secret in its own file, after which the contract check passes and a rerun changes nothing", async () => {
    fake = await startFakeStripe({ site: SITE, account: "blank" });
    const file = join(scratch, "keys", "webhook-secret");
    const first = await run({ [SETUP]: fake.key, APP_URL: SITE }, ["--secret-file", file]);
    expect(first.code).toBe(0);
    expect(first.out).toContain("The account is set up: all 11 checks match the guide.");
    expect(first.out).toMatch(/^done {2}webhook endpoint$/m);
    const secret = readFileSync(file, "utf8").trim();
    expect(secret).toMatch(/^whsec_[0-9a-f]{32}$/);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(first.out).not.toContain(secret);
    expect(first.out).not.toContain(fake.key);
    expect(await contract()).toMatchObject({ code: 0, out: expect.stringContaining("All 12 checks passed.") });

    const sent = writes().length;
    const second = await run({ [SETUP]: fake.key, APP_URL: SITE });
    expect(second.code).toBe(0);
    expect(second.out).toContain("The account is set up: all 11 checks match the guide.");
    expect(writes()).toHaveLength(sent);
    const other = await run({ [SETUP]: fake.key, APP_URL: SITE }, ["--descriptor", "TWC NYC"]);
    expect(other.code).toBe(0);
    expect(other.out).toContain("The account is set up: all 10 checks match the guide.");
    expect(other.out).toMatch(/Still to do in the Dashboard:\nby hand {3}statement descriptor +it is "TWC CLUB": in Settings → Business → Public details: set the statement descriptor to "TWC NYC"/);
  });

  it("refuses a live key without --live, a missing or unsafe secret file, and a bad address, sending nothing", async () => {
    fake = await startFakeStripe({ site: SITE, account: "blank" });
    expect(await run({ [SETUP]: "rk_live_x", APP_URL: SITE })).toEqual({ code: 2, out: "That's a live key: pass --live to set up the live account.\n" });
    expect(await run({ [SETUP]: "pk_test_x", APP_URL: SITE })).toMatchObject({ code: 2 });
    expect(await run({ [SETUP]: fake.key, APP_URL: SITE }, ["--live"])).toMatchObject({ code: 2 });
    expect(await run({ [SETUP]: fake.key, APP_URL: "http://club.test" })).toMatchObject({ code: 2 });
    expect(await run({ [SETUP]: fake.key, APP_URL: "https://thewomenscollective.club" })).toMatchObject({ code: 2 });
    expect(await run({ APP_URL: SITE })).toMatchObject({ code: 2 });
    expect(await run({ [SETUP]: fake.key, APP_URL: SITE }, ["--dry-run", "--descriptor", "WOMENS COLLECTIVE"])).toMatchObject({ code: 2, out: expect.stringContaining("--descriptor must be 5 to 10 characters") });
    expect(await run({ [SETUP]: "rk_live_x", APP_URL: SITE }, ["--descriptor", "--live"])).toEqual({ code: 2, out: "--descriptor needs a value.\n" });
    expect(await run({ [SETUP]: fake.key, APP_URL: SITE }, ["--secret-file"])).toEqual({ code: 2, out: "--secret-file needs a value.\n" });
    expect(fake.requests).toEqual([]);

    const noFile = await run({ [SETUP]: fake.key, APP_URL: SITE });
    expect(noFile).toMatchObject({ code: 2, out: expect.stringContaining("pass --secret-file <path>") });
    const inRepo = await run({ [SETUP]: fake.key, APP_URL: SITE }, ["--secret-file", "webhook-secret.txt"]);
    expect(inRepo).toMatchObject({ code: 2, out: expect.stringContaining("outside the repository") });
    symlinkSync(process.cwd(), join(scratch, "checkout"));
    const linked = await run({ [SETUP]: fake.key, APP_URL: SITE }, ["--secret-file", join(scratch, "checkout", "keys", "webhook-secret")]);
    expect(linked).toMatchObject({ code: 2, out: expect.stringContaining("outside the repository") });
    expect(writes()).toEqual([]);
  });
});
