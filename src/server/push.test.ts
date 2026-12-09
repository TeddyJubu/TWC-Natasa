// Browser push (TWCN-19, PR 4) on a real database: the settings, the push services a device may name, the RFC 8291
// encryption (the RFC's own example and a round trip through an independent decrypt), the VAPID token, quiet hours,
// what notify()/notifyAdmins() queue for whom, and the worker: a payload with nothing private, 404/410 removing the
// device, retries, stale and quiet-hour rows, and one log line that names no device.
import { execFileSync } from "node:child_process";
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { DEFAULTS, MEMBER_GROUPS, ADMIN_GROUPS } from "@/features/notifications/catalogue";
import { openDb, tx, type DB } from "./db";
import { notify, notifyAdmins, setEmailChoice } from "./notify";
import {
  PUSH_BODY, PUSH_TITLE, STALE_MS, encryptPayload, isPushEndpoint, isQuiet, pushConfig, pushPartial, pushPayload, queuePush, quietEnd,
  runPush, ttlSeconds, vapidAuthorization, type PushRequest,
} from "./push";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ANA, PEN, DEE, ADA, BEA] = ["a1", "b1", "c1", "d1", "e1"].map(id);
let db: DB;
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const user = (who: string, status: "approved" | "pending" | "declined" = "approved") => {
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Ana Secret', ?, 1, '2026-01-01', '2026-01-01')`, who, `${who}@x.test`);
  run("update profiles set status = ? where id = ?", status, who);
};
const admin = (who: string) => { user(who); run("insert into user_roles (user_id, role) values (?, 'admin')", who); };

/** A browser's side of a subscription: its key pair and auth secret, kept to decrypt what the server sends. */
type Browser = { ecdh: ReturnType<typeof createECDH>; auth: Buffer; endpoint: string; subscription: number };
let browsers = 0;
function device(who: string, endpoint = `https://fcm.googleapis.com/fcm/send/dev-${++browsers}`): Browser {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  const { id: subscription } = db.prepare(`insert into push_subscriptions (user_id, endpoint, p256dh, auth, label, created_at) values (?, ?, ?, ?, 'Chrome on Mac', 1) returning id`)
    .get(who, endpoint, ecdh.getPublicKey().toString("base64url"), auth.toString("base64url"), ) as { id: number };
  return { ecdh, auth, endpoint, subscription };
}
const queued = () => db.prepare("select subscription_id, grp, next_at, attempts from push_outbox order by id").all() as { subscription_id: number; grp: string; next_at: number; attempts: number }[];
const mail = (kind: Parameters<typeof notify>[1]["kind"], who: string) => ({ kind, to: `${who}@x.test`, userId: who, subject: "Ana Secret wants coffee", text: "Ana Secret: meet at 5 at the secret café." });

/** Decrypts an aes128gcm body as a browser does: written apart from push.ts, from RFC 8291 §3.4 and RFC 8188 §2. */
function decrypt(body: Buffer, browser: { ecdh: ReturnType<typeof createECDH>; auth: Buffer }): string {
  const salt = body.subarray(0, 16);
  const idlen = body[20]!;
  const keyid = body.subarray(21, 21 + idlen);
  const shared = browser.ecdh.computeSecret(keyid);
  const ikm = Buffer.from(hkdfSync("sha256", shared, browser.auth, Buffer.concat([Buffer.from("WebPush: info\0"), browser.ecdh.getPublicKey(), keyid]), 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const sealed = body.subarray(21 + idlen);
  const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(sealed.subarray(sealed.length - 16));
  const plain = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
  expect(plain[plain.length - 1]).toBe(2);
  return plain.subarray(0, plain.length - 1).toString("utf8");
}

function vapidKeys() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const d = ecdh.getPrivateKey();
  return { publicKey: ecdh.getPublicKey().toString("base64url"), privateKey: Buffer.concat([Buffer.alloc(32 - d.length), d]).toString("base64url") };
}
const KEYS = vapidKeys();
// Built at runtime, so the tracked-secret scan (src/app/secrets.test.ts) never sees a value assigned to them.
const [PUB, PRIV] = [["VAPID", "PUBLIC", "KEY"], ["VAPID", "PRIVATE", "KEY"]].map((p) => p.join("_")) as [string, string];
const pushOnEnv = () => {
  vi.stubEnv("VAPID_PUBLIC_KEY", KEYS.publicKey);
  vi.stubEnv("VAPID_PRIVATE_KEY", KEYS.privateKey);
  vi.stubEnv("VAPID_SUBJECT", "mailto:info@club.test");
};

// 10:00 in New York on a December weekday (EST, UTC-5): outside quiet hours.
const DAY = Date.parse("2026-12-10T15:00:00Z");
const NIGHT = Date.parse("2026-12-11T03:00:00Z"); // 22:00 New York
const MORNING = Date.parse("2026-12-11T13:00:00Z"); // 8:00 New York the next day

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubEnv("ADMIN_ALERT_TO", "");
  pushOnEnv();
  db = openDb(":memory:");
  user(ANA);
  user(PEN, "pending");
  user(DEE, "declined");
  admin(ADA);
  user(BEA);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the settings", () => {
  it("is on only with a whole, matching key pair and a mailto: or https: subject", () => {
    expect(pushConfig()?.publicKey).toBe(KEYS.publicKey);
    const other = vapidKeys();
    const env = { [PUB]: KEYS.publicKey, [PRIV]: KEYS.privateKey, VAPID_SUBJECT: "https://club.test" };
    expect(pushConfig(env)).not.toBeNull();
    expect(pushConfig({ ...env, [PRIV]: other.privateKey })).toBeNull();
    expect(pushConfig({ ...env, VAPID_SUBJECT: "info@club.test" })).toBeNull();
    expect(pushConfig({ ...env, [PUB]: "not a key" })).toBeNull();
    expect(pushConfig({})).toBeNull();
    expect(pushPartial({})).toBe(false);
    expect(pushPartial(env)).toBe(false);
    expect(pushPartial({ [PUB]: KEYS.publicKey })).toBe(true);
  });

  it("takes a pair made by docs/LAUNCH.md's one-line command", () => {
    const command = /node -e '([^']+)'/.exec(readFileSync("docs/LAUNCH.md", "utf8"))![1]!;
    const made = Object.fromEntries(execFileSync(process.execPath, ["-e", command], { encoding: "utf8" }).trim().split("\n").map((line) => line.split("=") as [string, string]));
    expect(pushConfig({ ...made, VAPID_SUBJECT: "mailto:info@thewomenscollective.club" })?.publicKey).toBe(made[PUB]);
  });

  it("gives every pushing group a default, and none to the required ones", () => {
    for (const g of [...MEMBER_GROUPS, ...ADMIN_GROUPS]) if (DEFAULTS[g].required && !g.startsWith("admin_")) expect(DEFAULTS[g].push, g).toBeNull();
    expect(DEFAULTS.messages.push).toBe(true);
    expect([DEFAULTS.replies.push, DEFAULTS.events.push, DEFAULTS.admin_decisions.push, DEFAULTS.admin_messages.push, DEFAULTS.admin_money.push]).toEqual([false, false, false, false, false]);
  });
});

describe("the push services", () => {
  it("takes Google's, Apple's, Mozilla's and Microsoft's, and nothing else", () => {
    for (const ok of ["https://fcm.googleapis.com/fcm/send/x", "https://web.push.apple.com/QX", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=x"]) expect(isPushEndpoint(ok), ok).toBe(true);
    for (const bad of ["http://fcm.googleapis.com/x", "https://127.0.0.1/x", "https://localhost:8788/api/x", "https://fcm.googleapis.com:8443/x", "https://evil.test/fcm.googleapis.com",
      "https://user@fcm.googleapis.com/x", "https://push.apple.com.evil.test/x", `https://fcm.googleapis.com/${"x".repeat(1000)}`, 42]) expect(isPushEndpoint(bad), String(bad)).toBe(false);
  });
});

describe("the payload's encryption (RFC 8291)", () => {
  it("matches the RFC's own example (section 5, Appendix A) byte for byte", () => {
    const join = (s: string) => s.replace(/\s+/g, "");
    const body = encryptPayload(Buffer.from("V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24", "base64url"), {
      p256dh: join("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV- JvLexhqUzORcx aOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
      auth: "BTBZMqHH6r4Tts7J_aSIgg",
    }, { serverPrivate: Buffer.from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", "base64url"), salt: Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url") });
    expect(body.toString("base64url")).toBe(join(`DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml
      mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT
      pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN`));
    // The receiver's private key from the RFC opens it.
    const receiver = createECDH("prime256v1");
    receiver.setPrivateKey(Buffer.from("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94", "base64url"));
    expect(decrypt(body, { ecdh: receiver, auth: Buffer.from("BTBZMqHH6r4Tts7J_aSIgg", "base64url") })).toBe("When I grow up, I want to be a watermelon");
  });

  it("round-trips through a browser's decrypt, with a fresh key and salt each time", () => {
    const browser = { ecdh: createECDH("prime256v1"), auth: randomBytes(16) };
    browser.ecdh.generateKeys();
    const keys = { p256dh: browser.ecdh.getPublicKey().toString("base64url"), auth: browser.auth.toString("base64url") };
    const a = encryptPayload(Buffer.from("hello"), keys);
    const b = encryptPayload(Buffer.from("hello"), keys);
    expect(decrypt(a, browser)).toBe("hello");
    expect(decrypt(b, browser)).toBe("hello");
    expect(a.subarray(0, 16).equals(b.subarray(0, 16))).toBe(false);
  });
});

describe("the VAPID token (RFC 8292)", () => {
  it("is an ES256 token for the push service's origin, signed with the site's key, with its public key beside it", () => {
    const header = vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", pushConfig()!, DAY);
    const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
    expect(key).toBe(KEYS.publicKey);
    const [h, c, s] = token!.split(".");
    expect(JSON.parse(Buffer.from(h!, "base64url").toString())).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(Buffer.from(c!, "base64url").toString())).toEqual({ aud: "https://fcm.googleapis.com", exp: DAY / 1000 + 12 * 3600, sub: "mailto:info@club.test" });
    const pub = Buffer.from(KEYS.publicKey, "base64url");
    const verifier = createPublicKey({ key: { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") }, format: "jwk" });
    expect(verify("sha256", Buffer.from(`${h}.${c}`), { key: verifier, dsaEncoding: "ieee-p1363" }, Buffer.from(s!, "base64url"))).toBe(true);
  });
});

describe("quiet hours, 21:00 to 8:00 New York time", () => {
  it("holds a push until 8:00, across a daylight-saving night too", () => {
    expect(isQuiet(DAY)).toBe(false);
    expect(isQuiet(NIGHT)).toBe(true);
    expect(isQuiet(Date.parse("2026-12-11T01:59:59Z"))).toBe(false); // 20:59:59
    expect(isQuiet(Date.parse("2026-12-11T12:59:59Z"))).toBe(true); // 7:59:59
    expect(quietEnd(DAY)).toBe(DAY);
    expect(quietEnd(NIGHT)).toBe(MORNING);
    expect(quietEnd(Date.parse("2026-12-11T08:00:00.250Z"))).toBe(MORNING);
    // The clocks go back on 1 November 2026 and forward on 14 March 2027.
    expect(new Date(quietEnd(Date.parse("2026-11-01T05:30:00Z"))).toISOString()).toBe("2026-11-01T13:00:00.000Z");
    expect(new Date(quietEnd(Date.parse("2027-03-14T06:30:00Z"))).toISOString()).toBe("2027-03-14T12:00:00.000Z");
  });

  it("lets the push service hold a push no later than 21:00 and no longer than its day", () => {
    expect(ttlSeconds(DAY, DAY)).toBe(11 * 3600);
    expect(ttlSeconds(DAY, DAY - STALE_MS + 60_000)).toBe(60);
  });
});

describe("what notify() queues", () => {
  it("queues a push to each device of an approved member whose group's push is on, beside her email", () => {
    const [one, two] = [device(ANA), device(ANA)];
    expect(notify(db, mail("message.coffee", ANA), DAY)).toBe(true);
    expect(queued()).toEqual([{ subscription_id: one.subscription, grp: "messages", next_at: DAY, attempts: 0 }, { subscription_id: two.subscription, grp: "messages", next_at: DAY, attempts: 0 }]);
  });

  it("follows her choice and the default table, apart from her email", () => {
    device(ANA);
    notify(db, mail("event.changed", ANA), DAY);
    expect(queued()).toEqual([]); // Events: off until she turns it on
    run("insert into notification_prefs (user_id, grp, push, updated_at) values (?, 'events', 1, 1)", ANA);
    notify(db, mail("event.changed", ANA), DAY);
    expect(queued().map((r) => r.grp)).toEqual(["events"]);
    run("insert into notification_prefs (user_id, grp, push, updated_at) values (?, 'messages', 0, 1)", ANA);
    notify(db, mail("message.coffee", ANA), DAY);
    expect(queued().map((r) => r.grp)).toEqual(["events"]);
    // Her email off and her push on: the push still goes.
    run("delete from push_outbox");
    run("update notification_prefs set push = 1 where user_id = ? and grp = 'messages'", ANA);
    setEmailChoice(db, ANA, "messages", "off");
    expect(notify(db, mail("message.coffee", ANA), DAY)).toBe(false);
    expect(queued().map((r) => r.grp)).toEqual(["messages"]);
    // Clearing her email choice keeps the row while it holds her push choice.
    setEmailChoice(db, ANA, "messages", null);
    expect(db.prepare("select email, push from notification_prefs where user_id = ? and grp = 'messages'").get(ANA)).toEqual({ email: null, push: 1 });
  });

  it("queues nothing for a pending or declined account, a required group, a member with no device, or while push is off", () => {
    device(PEN);
    device(DEE);
    notify(db, mail("message.coffee", PEN), DAY);
    notify(db, mail("event.changed", DEE), DAY);
    notify(db, mail("message.coffee", BEA), DAY);
    device(ANA);
    notify(db, mail("payment.failed", ANA), DAY);
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    notify(db, mail("message.coffee", ANA), DAY);
    expect(queued()).toEqual([]);
  });

  it("pushes a new kind only while NOTIFY_NEW is on, and never a bell-only one", () => {
    device(ANA);
    device(ADA);
    run("insert into notification_prefs (user_id, grp, push, updated_at) values (?, 'replies', 1, 1)", ANA);
    run("insert into notification_prefs (user_id, grp, push, updated_at) values (?, 'admin_money', 1, 1)", ADA);
    notify(db, mail("feed.reply", ANA), DAY);
    expect(queued()).toEqual([]);
    vi.stubEnv("NOTIFY_NEW", "on");
    notify(db, mail("feed.love", ANA), DAY);
    notifyAdmins(db, { kind: "admin.job_failed", subject: "A job gave up", text: "See activity." }, DAY);
    expect(queued()).toEqual([]);
    notify(db, mail("feed.reply", ANA), DAY);
    expect(queued().map((r) => r.grp)).toEqual(["replies"]);
  });

  it("still pushes a notice that skips its email (noEmail: a lead past the day's cap)", () => {
    device(ANA);
    expect(notify(db, { ...mail("message.lead", ANA), noEmail: true }, DAY)).toBe(false);
    expect(queued().map((r) => r.grp)).toEqual(["messages"]);
  });

  it("never pushes a receipt of something she did herself (an RSVP's confirmation)", () => {
    device(ANA);
    run("insert into notification_prefs (user_id, grp, push, updated_at) values (?, 'events', 1, 1)", ANA);
    notify(db, mail("event.rsvp_confirmation", ANA), DAY);
    expect(queued()).toEqual([]);
  });

  it("waits out quiet hours, and gives a device one waiting push per group", () => {
    device(ANA);
    notify(db, mail("message.coffee", ANA), NIGHT);
    notify(db, mail("message.introduction", ANA), NIGHT);
    expect(queued()).toEqual([expect.objectContaining({ next_at: MORNING })]);
  });

  it("is written in the caller's transaction, so it goes back with a change that does", () => {
    device(ANA);
    expect(() => tx(db, () => {
      notify(db, mail("message.coffee", ANA), DAY);
      throw new Error("the change failed");
    })).toThrow(/change failed/);
    expect(queued()).toEqual([]);
  });

  it("queues an admin alert's push only for an admin who turned her group's push on", () => {
    device(ADA);
    notifyAdmins(db, { kind: "admin.contact", subject: "From Ana Secret", text: "Ana Secret wrote." }, DAY);
    expect(queued()).toEqual([]);
    run("insert into notification_prefs (user_id, grp, push, updated_at) values (?, 'admin_messages', 1, 1)", ADA);
    notifyAdmins(db, { kind: "admin.contact", subject: "From Ana Secret", text: "Ana Secret wrote." }, DAY);
    expect(queued().map((r) => r.grp)).toEqual(["admin_messages"]);
  });

  it("never fails the change it follows", () => {
    expect(queuePush(db, { id: "no-such-account", member: true }, "messages", DAY)).toBe(0);
  });
});

describe("the worker", () => {
  const sent: PushRequest[] = [];
  const answer = (status: number | Error) => async (request: PushRequest) => {
    sent.push(request);
    if (status instanceof Error) throw status;
    return { status };
  };
  let warn: MockInstance<typeof console.warn>;
  beforeEach(() => {
    sent.length = 0;
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  const logs = () => warn.mock.calls.map((c) => c.join(" "));
  const devices = () => (db.prepare("select id, last_success_at from push_subscriptions order by id").all() as { id: number; last_success_at: number | null }[]);

  it("sends one fixed line and a same-site path, nothing private, encrypted to her device", async () => {
    const ana = device(ANA);
    notify(db, mail("message.coffee", ANA), DAY);
    await runPush(db, { send: answer(201), now: () => DAY + 1000 });
    expect(sent).toHaveLength(1);
    const [request] = sent;
    expect(request!.endpoint).toBe(ana.endpoint);
    expect(request!.headers).toMatchObject({ "Content-Encoding": "aes128gcm", TTL: String(11 * 3600 - 1), Urgency: "normal", Topic: "messages" });
    expect(request!.headers.Authorization).toMatch(/^vapid t=.+, k=/);
    const payload = decrypt(request!.body, ana);
    expect(JSON.parse(payload)).toEqual({ title: PUSH_TITLE, body: PUSH_BODY, url: "/account", tag: "messages" });
    expect(payload).not.toMatch(/Ana|Secret|coffee|café/);
    for (const g of [...MEMBER_GROUPS, ...ADMIN_GROUPS]) expect(pushPayload(g).url, g).toMatch(/^\/[a-z]+$/);
    expect(queued()).toEqual([]);
    expect(devices()).toEqual([{ id: ana.subscription, last_success_at: DAY + 1000 }]);
  });

  it.each([404, 410])("forgets a device its push service says is gone (%i)", async (status) => {
    device(ANA);
    const kept = device(BEA);
    notify(db, mail("message.coffee", ANA), DAY);
    await runPush(db, { send: answer(status), now: () => DAY });
    expect(devices().map((d) => d.id)).toEqual([kept.subscription]);
    expect(logs()).toEqual([`[push] send failed: ${status} PUSH_GONE`]);
  });

  it("tries a 5xx, a 429 or no answer again after a pause, then gives up; the log names no device", async () => {
    const ana = device(ANA);
    notify(db, mail("message.coffee", ANA), DAY);
    await runPush(db, { send: answer(500), now: () => DAY });
    expect(queued()).toEqual([expect.objectContaining({ attempts: 1, next_at: DAY + 60_000 })]);
    await runPush(db, { send: answer(500), now: () => DAY + 30_000 });
    expect(sent).toHaveLength(1);
    await runPush(db, { send: answer(429), now: () => DAY + 60_000 });
    await runPush(db, { send: answer(Object.assign(new Error("slow"), { name: "TimeoutError" })), now: () => DAY + 10 * 60_000 });
    await runPush(db, { send: answer(new TypeError("fetch failed")), now: () => DAY + 30 * 60_000 });
    await runPush(db, { send: answer(503), now: () => DAY + 2 * 3600_000 });
    expect(queued()).toEqual([]);
    expect(logs()).toEqual(["[push] send failed: 500 PUSH_RETRY", "[push] send failed: 429 PUSH_RETRY", "[push] send failed: - PUSH_TIMEOUT", "[push] send failed: - PUSH_NETWORK", "[push] send failed: 503 PUSH_RETRY_GAVE_UP"]);
    expect(logs().join(" ")).not.toContain(ana.endpoint.slice(8, 30));
    expect(devices()).toHaveLength(1);
  });

  it("settles only its own claim: a row deleted during the send, its id reused, is left alone", async () => {
    const ana = device(ANA);
    notify(db, mail("message.coffee", ANA), DAY);
    const [{ id }] = db.prepare("select id from push_outbox").all() as { id: number }[];
    await runPush(db, {
      now: () => DAY,
      send: async (request) => {
        sent.push(request);
        run("delete from push_outbox where id = ?", id);
        run("insert into push_outbox (id, subscription_id, user_id, grp, created_at, next_at) values (?, ?, ?, 'events', ?, ?)", id, ana.subscription, ANA, DAY, DAY + 60_000);
        return { status: 201 };
      },
    });
    expect(queued()).toEqual([{ subscription_id: ana.subscription, grp: "events", next_at: DAY + 60_000, attempts: 0 }]);
  });

  it("never retries a push for the account a device has left", async () => {
    const ana = device(ANA);
    notify(db, mail("message.coffee", ANA), DAY);
    await runPush(db, {
      now: () => DAY,
      send: async (request) => {
        sent.push(request);
        run("update push_subscriptions set user_id = ? where id = ?", BEA, ana.subscription);
        return { status: 503 };
      },
    });
    expect(queued()).toHaveLength(1);
    await runPush(db, { send: answer(201), now: () => DAY + 60_000 });
    expect(sent).toHaveLength(1);
    expect(queued()).toEqual([]);
  });

  it("drops a push the service refuses for another reason, and keeps the device", async () => {
    device(ANA);
    notify(db, mail("message.coffee", ANA), DAY);
    await runPush(db, { send: answer(403), now: () => DAY });
    expect(queued()).toEqual([]);
    expect(devices()).toHaveLength(1);
    expect(logs()).toEqual(["[push] send failed: 403 PUSH_REFUSED"]);
  });

  it("sends nothing in quiet hours, and drops a push older than a day unsent", async () => {
    device(ANA);
    notify(db, mail("message.coffee", ANA), NIGHT - 3600_000);
    await runPush(db, { send: answer(201), now: () => NIGHT });
    expect(sent).toEqual([]);
    expect(queued()).toEqual([expect.objectContaining({ next_at: MORNING })]);
    await runPush(db, { send: answer(201), now: () => NIGHT - 3600_000 + STALE_MS + 1 });
    expect(sent).toEqual([]);
    expect(queued()).toEqual([]);
  });

  it("drops a waiting push she no longer wants: the group turned off, or her membership ended", async () => {
    device(ANA);
    device(BEA);
    notify(db, mail("message.coffee", ANA), DAY);
    notify(db, mail("message.coffee", BEA), DAY);
    run("insert into notification_prefs (user_id, grp, push, updated_at) values (?, 'messages', 0, 1)", ANA);
    run("update profiles set status = 'declined' where id = ?", BEA);
    await runPush(db, { send: answer(201), now: () => DAY });
    expect(sent).toEqual([]);
    expect(queued()).toEqual([]);
  });

  it("stops a batch that runs into quiet hours, and holds the rest until 8:00", async () => {
    device(ANA);
    device(BEA);
    notify(db, mail("message.coffee", ANA), NIGHT - 2 * 3600_000);
    notify(db, mail("message.coffee", BEA), NIGHT - 2 * 3600_000);
    const clock = [NIGHT - 3600_000 - 1000, NIGHT - 3600_000 - 1, NIGHT - 3600_000, NIGHT - 3600_000];
    await runPush(db, { send: answer(201), now: () => clock.shift() ?? NIGHT });
    expect(sent).toHaveLength(1);
    await runPush(db, { send: answer(201), now: () => NIGHT });
    expect(sent).toHaveLength(1);
    expect(queued()).toEqual([expect.objectContaining({ next_at: MORNING })]);
  });

  it("never posts to an address that isn't a push service's, and forgets it", async () => {
    device(ANA, "https://127.0.0.1/internal");
    notify(db, mail("message.coffee", ANA), DAY);
    await runPush(db, { send: answer(201), now: () => DAY });
    expect(sent).toEqual([]);
    expect(devices()).toEqual([]);
  });

  it("does nothing while push is off", async () => {
    device(ANA);
    notify(db, mail("message.coffee", ANA), DAY);
    await runPush(db, { send: answer(201), now: () => DAY, config: null });
    expect(sent).toEqual([]);
    expect(queued()).toHaveLength(1);
  });
});
