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
      "create coupon first_year_2027", "create customer portal", "create webhook endpoint", "ok everything else",
    ]);
    expect(steps.find((s) => s.what === "customer portal")?.detail).toBe("the club's own configuration: card and invoices only");
    expect(steps.at(-1)?.detail).toBe("left alone: 0 products, 0 coupons, 1 portal configuration, 0 webhook endpoints");
    const accountDefault = structuredClone(fake.objects.get("bpc_default"));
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
    // The account's default portal is another business's to set, in a shared account: never written.
    expect(fake.objects.get("bpc_default")).toEqual(accountDefault);
    expect(writes().some((w) => w.path.includes("bpc_default"))).toBe(false);
    const club = [...fake.objects.values()].find((o) => o.object === "billing_portal.configuration" && (o.metadata as Record<string, string>).twc === "club")!;
    expect(club).toMatchObject({ is_default: false, default_return_url: `${SITE}/account/billing` });
    expect([...fake.objects.values()].filter((o) => o.object === "product").map((p) => p.statement_descriptor)).toEqual(["TWC CLUB", "TWC CLUB", "TWC CLUB", "TWC CLUB"]);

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
    expect(summary(steps.filter((s) => s.action !== "ok"))).toEqual(["create price nonprofit_yearly"]);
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

  it("stops at the site's endpoint from before a move, rather than make a second with its own secret (TWCN-22)", async () => {
    fake = await startFakeStripe({ site: SITE.replace("://", "://new."), others: true });
    const steps = await planStripeSetup(fake.key, SITE, fake.origin, undefined, ["not an address", `${SITE.replace("://", "://NEW.")}:443/`]);
    const hook = steps.find((s) => s.what === "webhook endpoint")!;
    expect(hook.action).toBe("conflict");
    expect(hook.detail).toBe(`${SITE.replace("://", "://new.")}/api/stripe/webhook is the site's endpoint at its old address: change its URL to ${SITE}/api/stripe/webhook in the Dashboard (it keeps its signing secret), then run this again`);
    await expect(applyStripeSetup(steps, "run", () => {})).rejects.toThrow(/conflict/);
    expect(writes()).toEqual([]);
  });

  it("never takes another business's endpoint on a sibling host for the club's old one", async () => {
    fake = await startFakeStripe({ site: SITE.replace("://", "://studio."), others: true });
    const steps = await planStripeSetup(fake.key, SITE, fake.origin, undefined, [SITE.replace("://", "://new.")]);
    expect(steps.find((s) => s.what === "webhook endpoint")!.action).toBe("create");
  });

  it("writes only the club's objects in an account another business shares, and leaves that business's alone (TWCN-18)", async () => {
    fake = await startFakeStripe({ site: SITE, account: "blank", others: true });
    const before = structuredClone(Object.fromEntries(["prod_other", "price_other", "other_coupon", "we_other", "bpc_default"].map((id) => [id, fake.objects.get(id)])));
    const steps = await plan();
    expect(steps.at(-1)).toMatchObject({ what: "everything else", info: true, detail: "left alone: 1 product, 1 coupon, 1 portal configuration, 1 webhook endpoint" });
    await applyStripeSetup(steps, "run", () => {});
    expect(await contractFailures()).toEqual([]);
    expect(Object.fromEntries(Object.keys(before).map((id) => [id, fake.objects.get(id)]))).toEqual(before);
    expect(writes().map((w) => w.path).filter((path) => /other|bpc_default/.test(path))).toEqual([]);
  });

  it("stops when another business's price holds one of the club's lookup keys, or two portals are marked as the club's", async () => {
    fake = await startFakeStripe({ site: SITE, others: true });
    Object.assign(fake.objects.get("price_member_monthly")!, { product: "prod_other", metadata: {} });
    Object.assign(fake.objects.get("price_nonprofit_yearly")!, { product: "prod_other", active: false });
    fake.objects.set("bpc_twin", { ...structuredClone(fake.objects.get("bpc_club")!), id: "bpc_twin" });
    const steps = await plan();
    expect(steps.filter((s) => s.action === "conflict").map((s) => `${s.what}: ${s.detail.split(":")[0]}`)).toEqual([
      "price member_monthly: it is on another product (prod_other), not one of the club's",
      "price nonprofit_yearly: an archived price on another product (prod_other) holds this lookup key",
      "customer portal: 2 portal configurations are marked as the club's",
    ]);
    await expect(applyStripeSetup(steps, "run", () => {})).rejects.toThrow(/conflict/);
    expect(writes()).toEqual([]);
    expect(await contractFailures()).toEqual([
      "price member_monthly: on another product (prod_other), not one of the club's; metadata.plan is missing, should be member_monthly",
      "price nonprofit_yearly: no active price has this lookup key",
      "customer portal: 2 configurations are marked as the club's (twc=club), so the site would use none",
    ]);
  });

  it("tells a price made in the Dashboard from another business's, and takes neither over", async () => {
    fake = await startFakeStripe({ site: SITE, others: true });
    Object.assign(fake.objects.get("price_member_yearly")!, { product: "prod_by_hand" });
    const steps = await plan();
    const [conflict] = steps.filter((s) => s.action === "conflict");
    expect(conflict).toMatchObject({ what: "price member_yearly" });
    expect(conflict!.detail).toContain("it is on a product made in the Dashboard (prod_by_hand), not the club's twc_member. If it is the club's, clear its lookup key and archive it in the Dashboard");
    await expect(applyStripeSetup(steps, "run", () => {})).rejects.toThrow(/conflict/);
    expect(writes()).toEqual([]);
    // Freed in the Dashboard, the script makes the price on the club's own product.
    Object.assign(fake.objects.get("price_member_yearly")!, { lookup_key: null, active: false });
    const again = await plan();
    expect(again.filter((s) => s.action === "conflict")).toEqual([]);
    expect(again.find((s) => s.what === "price member_yearly")).toMatchObject({ action: "create", detail: "$250 a year on Member" });
  });

  it("writes nothing when part of the account can't be read", async () => {
    fake = await startFakeStripe({ site: SITE, account: "blank" });
    fake.failNext(503);
    const steps = await plan();
    expect(steps.filter((s) => s.action === "error").map((s) => s.detail)).toEqual(PLAN_KEYS.map(() => "couldn't read prices (unavailable)"));
    await expect(applyStripeSetup(steps, "run", () => {})).rejects.toThrow(/unread/);
    expect(writes()).toEqual([]);
  });

  it("puts the club's statement descriptor on its products, never on the account", async () => {
    fake = await startFakeStripe({ site: SITE });
    Object.assign(fake.objects.get("twc_business")!, { statement_descriptor: "WOMENS COLLECTIVE" });
    expect((await plan()).filter((s) => s.action !== "ok").map((s) => `${s.action} ${s.what}: ${s.detail}`)).toEqual(['update product Business: statement descriptor "TWC CLUB"']);
    const other = await planStripeSetup(fake.key, SITE, fake.origin, "TWC NYC");
    expect(other.filter((s) => s.action !== "ok").map((s) => s.what)).toEqual(["product Member", "product Business", "product Nonprofit", "product Founder Business"]);
    await applyStripeSetup(other, "run", () => {});
    expect(fake.objects.get("twc_nonprofit")).toMatchObject({ statement_descriptor: "TWC NYC" });
    expect(writes().some((w) => w.path === "/v1/account")).toBe(false);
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
    expect(dry.out).toContain("filtered to the products Member, Business, Nonprofit and Founder Business");
    expect(dry.out).toMatch(/^ok +everything else +left alone: 0 products, 0 coupons, 1 portal configuration, 0 webhook endpoints$/m);
    expect(dry.out).not.toContain(fake.key);
    expect(writes()).toEqual([]);
  });

  it("sets the account up with the secret in its own file, after which the contract check passes and a rerun changes nothing", async () => {
    fake = await startFakeStripe({ site: SITE, account: "blank" });
    const file = join(scratch, "keys", "webhook-secret");
    const first = await run({ [SETUP]: fake.key, APP_URL: SITE }, ["--secret-file", file]);
    expect(first.code).toBe(0);
    expect(first.out).toContain("The account is set up: all 14 checks match the guide.");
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
    expect(second.out).toContain("The account is set up: all 14 checks match the guide.");
    expect(writes()).toHaveLength(sent);
    const other = await run({ [SETUP]: fake.key, APP_URL: SITE }, ["--descriptor", "TWC NYC"]);
    expect(other.code).toBe(0);
    expect(other.out).toMatch(/^done {2}product Member$/m);
    expect(other.out).toContain("The account is set up: all 14 checks match the guide.");
    expect(fake.objects.get("twc_member")).toMatchObject({ statement_descriptor: "TWC NYC" });
  });

  it("refuses a live key without --live, a missing or unsafe secret file, and a bad address, sending nothing", async () => {
    fake = await startFakeStripe({ site: SITE, account: "blank" });
    expect(await run({ [SETUP]: "rk_live_x", APP_URL: SITE })).toEqual({ code: 2, out: "That's a live key: pass --live to set up the live account.\n" });
    expect(await run({ [SETUP]: "pk_test_x", APP_URL: SITE })).toMatchObject({ code: 2 });
    expect(await run({ [SETUP]: fake.key, APP_URL: SITE }, ["--live"])).toMatchObject({ code: 2 });
    expect(await run({ [SETUP]: fake.key, APP_URL: "http://club.test" })).toMatchObject({ code: 2 });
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
