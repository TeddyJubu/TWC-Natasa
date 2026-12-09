// Account → Notifications' browser push functions (TWCN-19, PR 4) on a real database: who may read, turn a device on
// or off and choose; which addresses and keys are taken; one device per address; her devices only.
import { createECDH, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { setEmailChoice } from "@/server/notify";
import { MAX_DEVICES } from "@/server/push";
import { pushView, removePush, setPushPref, subscribePush } from "./push.server";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ANA, BEA, PEN, ADA] = ["a1", "a2", "b1", "d1"].map(id);
let db: DB;
const as = (who: string | null, over: object = {}): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test`, ...over } : null });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const user = (who: string, status: "approved" | "pending" = "approved") => {
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, '2026-01-01', '2026-01-01')`, who, `${who}@x.test`);
  run("update profiles set status = ? where id = ?", status, who);
};
const ecdh = createECDH("prime256v1");
ecdh.generateKeys();
const keys = { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") };
const sub = (n: number | string, over: object = {}) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, keys, label: "Chrome on Mac", ...over });
const PUBLIC = (() => { const k = createECDH("prime256v1"); k.generateKeys(); return { pub: k.getPublicKey().toString("base64url"), priv: k.getPrivateKey() }; })();

beforeEach(() => {
  vi.stubEnv("VAPID_PUBLIC_KEY", PUBLIC.pub);
  vi.stubEnv("VAPID_PRIVATE_KEY", Buffer.concat([Buffer.alloc(32 - PUBLIC.priv.length), PUBLIC.priv]).toString("base64url"));
  vi.stubEnv("VAPID_SUBJECT", "mailto:info@club.test");
  db = openDb(":memory:");
  user(ANA);
  user(BEA);
  user(PEN, "pending");
  user(ADA);
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADA);
});
afterEach(() => vi.unstubAllEnvs());

describe("reading", () => {
  it("needs a session; gives the key, her groups and devices to a member, and only her own devices", () => {
    expect(() => pushView(as(null))).toThrow(/sign in/i);
    subscribePush(as(BEA), sub("bea"));
    const v = pushView(as(ANA));
    expect(v).toMatchObject({ publicKey: PUBLIC.pub, member: true, devices: [], adminGroups: [] });
    expect(v.groups).toEqual([{ group: "messages", label: "Someone wrote to you", push: true }, { group: "events", label: "Events", push: false }]);
  });

  it("offers a pending account nothing to turn on", () => {
    expect(pushView(as(PEN))).toMatchObject({ publicKey: null, member: false, groups: [], adminGroups: [] });
  });

  it("gives an admin her own groups, once she has passed her second factor", () => {
    expect(pushView(as(ADA)).adminGroups.map((g) => g.group)).toEqual(["admin_decisions", "admin_messages", "admin_money"]);
    expect(pushView(as(ADA, { unprovenAdmin: "second-factor" })).adminGroups).toEqual([]);
  });

  it("offers no key while push is off on the server", () => {
    vi.stubEnv("VAPID_SUBJECT", "");
    expect(pushView(as(ANA)).publicKey).toBeNull();
    expect(() => subscribePush(as(ANA), sub(1))).toThrow(expect.objectContaining({ status: 409, code: "PUSH_OFF" }));
  });
});

describe("turning a device on", () => {
  it("is a member's: signed out and pending are refused", () => {
    expect(() => subscribePush(as(null), sub(1))).toThrow(/sign in/i);
    expect(() => subscribePush(as(PEN), sub(1))).toThrow(/Members only/);
  });

  it("takes only a push service's address and whole keys", () => {
    for (const bad of [sub(1, { endpoint: "https://127.0.0.1/x" }), sub(1, { endpoint: "http://fcm.googleapis.com/x" }), sub(1, { keys: { ...keys, auth: "short" } }),
      sub(1, { keys: { ...keys, p256dh: Buffer.alloc(65, 4).toString("base64url") } }), sub(1, { keys: null }), null, "x"]) {
      expect(() => subscribePush(as(ANA), bad), JSON.stringify(bad)).toThrow(/Invalid device/);
    }
    expect(db.prepare("select count(*) as n from push_subscriptions").get()).toEqual({ n: 0 });
  });

  it("stores it with a one-line name, and moves an address another account had", () => {
    expect(subscribePush(as(BEA), sub("shared")).devices).toHaveLength(1);
    const v = subscribePush(as(ANA), sub("shared", { label: "Safari\non iPhone".repeat(10) }), 5);
    expect(v.devices).toEqual([{ id: expect.any(Number), endpoint: sub("shared").endpoint, label: "Safari on iPhoneSafari on iPhoneSafari on iPhoneSafari on iP", createdAt: 5, lastSuccessAt: null }]);
    expect(pushView(as(BEA)).devices).toEqual([]);
  });

  it("drops what was waiting for the account a device leaves", () => {
    const [bea] = subscribePush(as(BEA), sub("shared")).devices;
    run("insert into push_outbox (subscription_id, user_id, grp, created_at, next_at) values (?, ?, 'messages', 1, 1)", bea!.id, BEA);
    subscribePush(as(BEA), sub("shared"));
    expect(db.prepare("select count(*) as n from push_outbox").get()).toEqual({ n: 1 });
    subscribePush(as(ANA), sub("shared"));
    expect(db.prepare("select count(*) as n from push_outbox").get()).toEqual({ n: 0 });
  });

  it(`keeps her newest ${MAX_DEVICES} devices`, () => {
    for (let n = 0; n <= MAX_DEVICES; n++) subscribePush(as(ANA), sub(n), n);
    const devices = pushView(as(ANA)).devices;
    expect(devices).toHaveLength(MAX_DEVICES);
    expect(devices.some((d) => d.endpoint === sub(0).endpoint)).toBe(false);
  });
});

describe("turning a device off", () => {
  it("removes hers by id or address, and never another's", () => {
    const [mine] = subscribePush(as(ANA), sub("a")).devices;
    subscribePush(as(ANA), sub("a2"));
    const [hers] = subscribePush(as(BEA), sub("b")).devices;
    expect(() => removePush(as(null), { id: mine!.id })).toThrow(/sign in/i);
    expect(removePush(as(ANA), { id: hers!.id }).devices).toHaveLength(2);
    expect(removePush(as(ANA), { endpoint: sub("b").endpoint }).devices).toHaveLength(2);
    expect(removePush(as(ANA), { id: mine!.id }).devices.map((d) => d.endpoint)).toEqual([sub("a2").endpoint]);
    expect(removePush(as(ANA), { endpoint: sub("a2").endpoint }).devices).toEqual([]);
    expect(pushView(as(BEA)).devices).toHaveLength(1);
    expect(() => removePush(as(ANA), {})).toThrow(/Invalid device/);
  });
});

describe("choosing push per group", () => {
  it("stores a member's choice beside her email choice, which stays the default's", () => {
    expect(setPushPref(as(ANA), { group: "events", push: true }, 1).groups.find((g) => g.group === "events")!.push).toBe(true);
    expect(db.prepare("select email, push from notification_prefs where user_id = ? and grp = 'events'").get(ANA)).toEqual({ email: null, push: 1 });
    setEmailChoice(db, ANA, "events", "off");
    setEmailChoice(db, ANA, "events", null);
    expect(db.prepare("select email, push from notification_prefs where user_id = ? and grp = 'events'").get(ANA)).toEqual({ email: null, push: 1 });
  });

  it("refuses a group that never pushes or isn't sent yet, an admin group to a member, and anyone not in", () => {
    for (const group of ["payments", "community", "replies", "admin_system", "nope"]) expect(() => setPushPref(as(ADA), { group, push: true }), group).toThrow(/Invalid choice/);
    expect(() => setPushPref(as(ANA), { group: "messages", push: "yes" })).toThrow(/Invalid choice/);
    expect(() => setPushPref(as(ANA), { group: "admin_messages", push: true })).toThrow(/Admins only/);
    expect(() => setPushPref(as(PEN), { group: "messages", push: false })).toThrow(/Members only/);
    expect(() => setPushPref(as(null), { group: "messages", push: false })).toThrow(/sign in/i);
    expect(setPushPref(as(ADA), { group: "admin_messages", push: true }).adminGroups.find((g) => g.group === "admin_messages")!.push).toBe(true);
  });
});
