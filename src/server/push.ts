// Server-only: browser push (TWCN-19, PR 4; docs/agents/notifications.md). Standard Web Push from the site's own key
// pair to the browser makers' free push services, nothing bought: RFC 8030 (the request), RFC 8291 (the payload,
// aes128gcm, encrypted to the browser's key) and RFC 8292 (VAPID: an ES256 token signed with VAPID_PRIVATE_KEY), all
// with node:crypto. Off unless VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT are set and make a whole: then no
// push is queued or sent and the page offers no button.
//
// `queuePush` (called by notify()/notifyAdmins(), in the caller's transaction) writes one push_outbox row per device of
// an approved member or an admin whose group's push is on. A row holds only the group: the payload is one fixed line
// and a same-site path chosen by the group, never a name, a message or an event's title. The worker (`startPush`, from
// src/server.ts beside the mail outbox) sends what is due, one at a time with a 10-second timeout: a 2xx deletes the
// row; a 404 or 410 deletes the device (the push service says it is gone); a 429, a 5xx or no answer is tried again
// after a growing pause; anything else is dropped. Nothing goes between 21:00 and 8:00 New York time: a push due then
// waits until 8:00, and one older than a day is dropped unsent. Each failure is one log line of the status and a fixed
// code, never the device's address or keys.
import { createCipheriv, createECDH, createPrivateKey, createPublicKey, hkdfSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { DEFAULTS, type Group } from "@/features/notifications/catalogue";
import type { DB } from "./db";

type Env = Record<string, string | undefined>;

/** How long a send may take, answer included. */
export const PUSH_TIMEOUT_MS = 10_000;
/** A push not sent within a day of its notification is dropped: it would no longer be news. */
export const STALE_MS = 24 * 60 * 60_000;
/** Tries a row gets, and the pause before each retry, by the try that failed. */
export const MAX_TRIES = 5;
export const RETRY_AFTER_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];
export const TICK_MS = 15_000;
/** A claim's lease: past the send's own timeout, so a live send is never taken back. */
const LEASE_MS = 2 * 60_000;
const BATCH = 20;
/** Devices one account may have; a new one past it replaces her oldest. */
export const MAX_DEVICES = 10;
/** Quiet hours, New York time: from 21:00 until 8:00. */
export const QUIET_ZONE = "America/New_York";
export const QUIET_FROM = 21;
export const QUIET_UNTIL = 8;

// ---------- settings ----------

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const fromB64u = (s: string) => (/^[A-Za-z0-9_-]*$/.test(s) ? Buffer.from(s, "base64url") : Buffer.alloc(0));

export type PushConfig = { publicKey: string; key: KeyObject; subject: string };

const NAMES = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"];
let cached: { raw: string; config: PushConfig | null } | null = null;

/**
 * The settings, or null (off) unless all three are set and whole: the public key a P-256 point (65 bytes, base64url),
 * the private key its 32-byte scalar, and the subject a mailto: or https: address the push services can reach the
 * club at. Read at each call, so a restart flips it.
 */
export function pushConfig(env: Env = process.env): PushConfig | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim() ?? "";
  const privateKey = env.VAPID_PRIVATE_KEY?.trim() ?? "";
  const subject = env.VAPID_SUBJECT?.trim() ?? "";
  const raw = `${publicKey}\n${privateKey}\n${subject}`;
  if (cached?.raw === raw) return cached.config;
  cached = { raw, config: parse(publicKey, privateKey, subject) };
  return cached.config;
}

function parse(publicKey: string, privateKey: string, subject: string): PushConfig | null {
  if (!/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(subject) && !/^https:\/\/[^\s/]+(\/\S*)?$/.test(subject)) return null;
  const pub = fromB64u(publicKey);
  const d = fromB64u(privateKey);
  if (pub.length !== 65 || pub[0] !== 4 || d.length !== 32) return null;
  try {
    const key = createPrivateKey({ key: { kty: "EC", crv: "P-256", d: b64u(d), x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) }, format: "jwk" });
    const jwk = createPublicKey(key).export({ format: "jwk" });
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(d);
    if (!ecdh.getPublicKey().equals(pub) || jwk.x !== b64u(pub.subarray(1, 33))) return null;
    return { publicKey: b64u(pub), key, subject };
  } catch {
    return null;
  }
}

export const pushOn = (env: Env = process.env) => pushConfig(env) !== null;
/** Some of the three set but not a whole: the start-up log says so (names only), and push stays off. */
export const pushPartial = (env: Env = process.env) => NAMES.some((n) => env[n]?.trim()) && !pushOn(env);

// ---------- the push services ----------

/**
 * The push services a browser's subscription may name: Google's (Chrome, Android, most Chromium browsers), Apple's
 * (Safari, home-screen web apps on iPhone and iPad), Mozilla's (Firefox) and Microsoft's (Edge). Anything else is
 * refused when stored and never posted to, so a member can't make the server post to an address of her choosing.
 */
export function isPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length > 1000) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return host === "fcm.googleapis.com" || host === "android.googleapis.com" || host === "updates.push.services.mozilla.com"
    || host === "web.push.apple.com" || host.endsWith(".push.apple.com") || host.endsWith(".notify.windows.com");
}

// ---------- VAPID (RFC 8292) ----------

/** `vapid t=<ES256 JWT>, k=<public key>` for this push service, good for 12 hours. */
export function vapidAuthorization(endpoint: string, config: PushConfig, now = Date.now()): string {
  const header = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 60 * 60, sub: config.subject })));
  const signature = sign("sha256", Buffer.from(`${header}.${claims}`), { key: config.key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${header}.${claims}.${b64u(signature)}, k=${config.publicKey}`;
}

// ---------- the payload (RFC 8291, aes128gcm per RFC 8188) ----------

/** The browser's keys for one subscription, base64url as the browser gives them. */
export type DeviceKeys = { p256dh: string; auth: string };

/** True when the keys are a P-256 point and a 16-byte secret. */
export function validKeys(keys: { p256dh?: unknown; auth?: unknown }): keys is DeviceKeys {
  if (typeof keys.p256dh !== "string" || typeof keys.auth !== "string") return false;
  const point = fromB64u(keys.p256dh);
  if (point.length !== 65 || point[0] !== 4 || fromB64u(keys.auth).length !== 16) return false;
  try {
    createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64u(point.subarray(1, 33)), y: b64u(point.subarray(33)) }, format: "jwk" });
    return true;
  } catch {
    return false;
  }
}

const RECORD_SIZE = 4096;

/**
 * The encrypted body for one device: a fresh ECDH key pair and salt each time (tests pass fixed ones to check the
 * RFC's own example). One record, the 0x02 delimiter after the plaintext and no padding.
 */
export function encryptPayload(plaintext: Uint8Array, keys: DeviceKeys, fixed: { serverPrivate?: Buffer; salt?: Buffer } = {}): Buffer {
  const uaPublic = fromB64u(keys.p256dh);
  const authSecret = fromB64u(keys.auth);
  const ecdh = createECDH("prime256v1");
  if (fixed.serverPrivate) ecdh.setPrivateKey(fixed.serverPrivate);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const salt = fixed.salt ?? randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(RECORD_SIZE);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

/** Where a push about each group takes her: a page on this site, never one person's. */
const PATH: Record<Group, string> = {
  security: "/account", decisions: "/account", payments: "/account", messages: "/account", replies: "/feed",
  events: "/calendar", community: "/account", admin_decisions: "/admin", admin_messages: "/admin", admin_money: "/admin",
  admin_system: "/admin", admin_summary: "/admin",
};
export const PUSH_TITLE = "The Women’s Collective";
export const PUSH_BODY = "You have a new notification from The Women’s Collective";

/** What a device shows: the same line for every notification and a path on this site. Nothing private. */
export const pushPayload = (group: Group) => ({ title: PUSH_TITLE, body: PUSH_BODY, url: PATH[group], tag: group });

// ---------- quiet hours ----------

const nyClock = new Intl.DateTimeFormat("en-US", { timeZone: QUIET_ZONE, hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" });
/** Seconds since midnight, New York time. */
function nySeconds(at: number): number {
  const parts = Object.fromEntries(nyClock.formatToParts(at).map((p) => [p.type, p.value]));
  return Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second);
}

export const isQuiet = (at: number) => {
  const s = nySeconds(at);
  return s >= QUIET_FROM * 3600 || s < QUIET_UNTIL * 3600;
};

/** The first moment from `at` that is outside quiet hours: `at` itself, or the coming 8:00 New York time. */
export function quietEnd(at: number): number {
  if (!isQuiet(at)) return at;
  const t = at - (at % 1000) + ((((QUIET_UNTIL * 3600 - nySeconds(at)) % 86_400) + 86_400) % 86_400) * 1000;
  // A daylight-saving night is an hour longer or shorter: set the clock right.
  return t + (QUIET_UNTIL * 3600 - nySeconds(t)) * 1000;
}

/** Seconds the push service may hold a push sent at `at`: until quiet hours start, and never past its stale limit. */
export function ttlSeconds(at: number, createdAt: number): number {
  const untilQuiet = ((QUIET_FROM * 3600 - nySeconds(at)) % 86_400 + 86_400) % 86_400;
  const untilStale = Math.floor((createdAt + STALE_MS - at) / 1000);
  return Math.max(0, Math.min(untilQuiet, untilStale));
}

// ---------- queueing ----------

/** Her push choice for a group: what she stored, else the default table's; false for a group that never pushes. */
export function pushChoice(db: DB, userId: string, group: Group): boolean {
  const fallback = DEFAULTS[group].push;
  if (fallback === null) return false;
  const row = db.prepare("select push from notification_prefs where user_id = ? and grp = ?").get(userId, group) as { push: number | null } | undefined;
  return row?.push == null ? fallback : row.push === 1;
}

/**
 * Queues a push about `group` to each device of an account, in the caller's transaction, when push is on, she is in
 * (approved, or an admin: `member`) and her group's push is on. A device with one already waiting for the group gets
 * no second. Never throws: a push is a nudge, and the change it follows must stand. The number queued.
 */
export function queuePush(db: DB, account: { id: string; member: boolean } | null, group: Group, now = Date.now()): number {
  if (!account?.member || !pushOn()) return 0;
  try {
    if (!pushChoice(db, account.id, group)) return 0;
    return Number(db.prepare(`insert into push_outbox (subscription_id, user_id, grp, created_at, next_at)
      select s.id, s.user_id, ?, ?, ? from push_subscriptions s where s.user_id = ?
        and not exists (select 1 from push_outbox o where o.subscription_id = s.id and o.grp = ? and o.claimed_at is null)`)
      .run(group, now, quietEnd(now), account.id, group).changes);
  } catch (error) {
    console.warn(`[push] not queued: ${(error as Error | null)?.name ?? "error"}`);
    return 0;
  }
}

// ---------- sending ----------

export type PushRequest = { endpoint: string; headers: Record<string, string>; body: Buffer };
export type PushSend = (request: PushRequest) => Promise<{ status: number }>;

/** Posts one push: no redirect followed, 10 seconds for the answer. */
export const postPush: PushSend = async ({ endpoint, headers, body }) => {
  const response = await fetch(endpoint, { method: "POST", headers, body: new Uint8Array(body), redirect: "error", signal: AbortSignal.timeout(PUSH_TIMEOUT_MS) });
  await response.body?.cancel().catch(() => undefined);
  return { status: response.status };
};

/** The request for one device: the encrypted payload, its TTL, a topic so a newer push replaces one still held. */
export function pushRequest(row: { endpoint: string; p256dh: string; auth: string; grp: Group; created_at: number }, config: PushConfig, now: number): PushRequest {
  return {
    endpoint: row.endpoint,
    headers: {
      Authorization: vapidAuthorization(row.endpoint, config, now),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(ttlSeconds(now, row.created_at)),
      Urgency: "normal",
      Topic: row.grp.replace(/_/g, "-"),
    },
    body: encryptPayload(Buffer.from(JSON.stringify(pushPayload(row.grp))), { p256dh: row.p256dh, auth: row.auth }),
  };
}

type Row = { id: number; subscription_id: number; owner: string; grp: Group; created_at: number; attempts: number; user_id: string; endpoint: string; p256dh: string; auth: string };

/** Whether the device's account still wants this push: in (approved, or an admin) and the group's push on. */
function stillWanted(db: DB, userId: string, group: Group): boolean {
  const inside = db.prepare(`select 1 from "user" u left join profiles p on p.id = u.id where u.id = ?
    and (p.status = 'approved' or exists (select 1 from user_roles r where r.user_id = u.id and r.role = 'admin'))`).get(userId);
  return !!inside && pushChoice(db, userId, group);
}

const log = (status: number | string, code: string) => console.warn(`[push] send failed: ${status} ${code}`);

/** One pass: drop stale rows, hold back what quiet hours forbid, send what is due. */
export async function runPush(db: DB, { send = postPush, now = Date.now, config = pushConfig() }: { send?: PushSend; now?: () => number; config?: PushConfig | null } = {}): Promise<void> {
  if (!config) return;
  const start = now();
  db.prepare("delete from push_outbox where created_at <= ?").run(start - STALE_MS);
  db.prepare("update push_outbox set claimed_at = null where claimed_at is not null and claimed_at <= ?").run(start - LEASE_MS);
  if (isQuiet(start)) {
    db.prepare("update push_outbox set next_at = ? where claimed_at is null and next_at < ?").run(quietEnd(start), quietEnd(start));
    return;
  }
  const due = db.prepare("select id from push_outbox where claimed_at is null and next_at <= ? order by next_at, id limit ?").all(start, BATCH) as { id: number }[];
  for (const { id } of due) {
    const at = now();
    // A batch that runs into 21:00 stops: the next run holds the rest until 8:00.
    if (isQuiet(at)) break;
    // The claim is the row's lease: every change after the send names it, so a row deleted meanwhile (a device moved
    // to another account) and its id reused is never settled by this send.
    if (!db.prepare("update push_outbox set claimed_at = ?, attempts = attempts + 1 where id = ? and claimed_at is null").run(at, id).changes) continue;
    const row = db.prepare(`select o.id, o.subscription_id, o.user_id as owner, o.grp, o.created_at, o.attempts, s.user_id, s.endpoint, s.p256dh, s.auth
      from push_outbox o join push_subscriptions s on s.id = o.subscription_id where o.id = ?`).get(id) as Row | undefined;
    if (!row) continue;
    // Asked again as it goes: she may have turned the group off, or stopped being a member, since it was queued; and
    // a device now another account's never gets a push queued for the one it left (a retry of one in flight included).
    if (row.owner !== row.user_id || !(row.grp in PATH) || !stillWanted(db, row.user_id, row.grp)) {
      db.prepare("delete from push_outbox where id = ? and claimed_at = ?").run(row.id, at);
      continue;
    }
    if (!isPushEndpoint(row.endpoint)) {
      db.prepare("delete from push_subscriptions where id = ?").run(row.subscription_id);
      log("-", "PUSH_BAD_DEVICE");
      continue;
    }
    let status: number | null = null;
    let failure = "PUSH_NETWORK";
    try {
      status = (await send(pushRequest(row, config, at))).status;
    } catch (error) {
      failure = (error as Error | null)?.name === "TimeoutError" ? "PUSH_TIMEOUT" : "PUSH_NETWORK";
    }
    const done = now();
    if (status !== null && status >= 200 && status < 300) {
      db.prepare("delete from push_outbox where id = ? and claimed_at = ?").run(row.id, at);
      db.prepare("update push_subscriptions set last_success_at = ? where id = ?").run(done, row.subscription_id);
    } else if (status === 404 || status === 410) {
      db.prepare("delete from push_subscriptions where id = ?").run(row.subscription_id);
      log(status, "PUSH_GONE");
    } else if (status !== null && status !== 429 && status < 500) {
      db.prepare("delete from push_outbox where id = ? and claimed_at = ?").run(row.id, at);
      log(status, "PUSH_REFUSED");
    } else if (row.attempts >= MAX_TRIES) {
      db.prepare("delete from push_outbox where id = ? and claimed_at = ?").run(row.id, at);
      log(status ?? "-", `${status === null ? failure : "PUSH_RETRY"}_GAVE_UP`);
    } else {
      const pause = RETRY_AFTER_MS[Math.min(row.attempts, RETRY_AFTER_MS.length) - 1]!;
      db.prepare("update push_outbox set claimed_at = null, next_at = ? where id = ? and claimed_at = ?").run(quietEnd(done + pause), row.id, at);
      log(status ?? "-", status === null ? failure : "PUSH_RETRY");
    }
  }
}

let worker: { db: DB; timer: ReturnType<typeof setInterval>; running: Promise<void> | null; again: boolean } | null = null;

function tick() {
  const w = worker;
  if (!w) return;
  if (w.running) {
    w.again = true;
    return;
  }
  w.running = runPush(w.db)
    .catch((error: unknown) => console.error("[push] run failed:", (error as Error | null)?.name ?? "unknown"))
    .finally(() => {
      w.running = null;
      if (w.again) {
        w.again = false;
        tick();
      }
    });
}

/** Starts the one push worker of this process (src/server.ts); it never keeps the process alive. A second call does nothing. */
export function startPush(db: DB): void {
  if (worker) return;
  worker = { db, timer: setInterval(tick, TICK_MS), running: null, again: false };
  worker.timer.unref();
  tick();
}

/** Stops the worker and waits for a run in progress: for tests. */
export async function stopPush(): Promise<void> {
  const w = worker;
  if (!w) return;
  clearInterval(w.timer);
  worker = null;
  await w.running;
}
