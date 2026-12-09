// Server-only: Account → Notifications' browser push (TWCN-19, PR 4; docs/agents/notifications.md). Her devices, turning
// one on (storing the subscription her browser made) or off, and her push choice per group. Reading is any signed-in
// account's; turning a device on and choosing are an approved member's or an admin's (an admin group's choice needs
// requireAdmin), since a pending or declined account gets no push.
import { ADMIN_GROUPS, DEFAULTS, MEMBER_GROUPS, isAdminGroup, isGroup, isLive, type Group } from "./catalogue";
import type { Ctx } from "@/server/context.server";
import type { DB } from "@/server/db";
import { AccessError, isAdmin, isMember, requireAdmin, requireMember, requireSession } from "@/server/guard";
import { newNotificationsOn } from "@/server/notify";
import { MAX_DEVICES, isPushEndpoint, pushChoice, pushConfig, validKeys } from "@/server/push";
import { bad, isObject } from "@/server/validate";
import type { PushGroupView, PushView } from "./types";

const groupRow = (db: DB, userId: string, group: Group): PushGroupView => ({ group, label: DEFAULTS[group].label, push: pushChoice(db, userId, group) });
/** A group she can choose push for: it pushes, it is sent today, and it isn't one she can't turn off. */
const pushable = (group: Group) => DEFAULTS[group].push !== null && isLive(group, newNotificationsOn());

/** Her push settings: the site's public key (null while push is off, or for an account not in), her devices, her groups. */
export function pushView({ db, actor }: Ctx): PushView {
  const me = requireSession(actor);
  const member = isMember(db, me.id) || isAdmin(db, me);
  const config = pushConfig();
  const devices = (db.prepare("select id, endpoint, label, created_at, last_success_at from push_subscriptions where user_id = ? order by created_at desc, id desc").all(me.id) as
    { id: number; endpoint: string; label: string; created_at: number; last_success_at: number | null }[])
    .map((d) => ({ id: d.id, endpoint: d.endpoint, label: d.label, createdAt: d.created_at, lastSuccessAt: d.last_success_at }));
  return {
    publicKey: config && member ? config.publicKey : null,
    member,
    devices,
    groups: member ? MEMBER_GROUPS.filter(pushable).map((g) => groupRow(db, me.id, g)) : [],
    adminGroups: isAdmin(db, me) ? ADMIN_GROUPS.filter(pushable).map((g) => groupRow(db, me.id, g)) : [],
  };
}

/** A device's name for her list, as her browser described itself: one line, at most 60 characters. */
const cleanLabel = (v: unknown) => (typeof v === "string" ? v.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim().slice(0, 60) : "") || "A browser";

/**
 * Stores the subscription this browser made: `{ endpoint, keys: { p256dh, auth }, label }`. The address must be one
 * of the known push services and the keys whole. The same address under another account moves here (one device, one
 * person: whoever turned it on last). Past MAX_DEVICES, her oldest goes.
 */
export function subscribePush(c: Ctx, input: unknown, now = Date.now()): PushView {
  const me = requireMember(c.db, c.actor);
  if (!pushConfig()) throw new AccessError("Notifications on this device aren’t available yet.", 409, "PUSH_OFF");
  if (!isObject(input) || !isPushEndpoint(input.endpoint) || !isObject(input.keys) || !validKeys(input.keys)) throw bad("device");
  const { endpoint, keys } = input;
  // A device moving to another account drops what was waiting for the account it leaves (one already in flight goes).
  c.db.prepare("delete from push_outbox where claimed_at is null and subscription_id in (select id from push_subscriptions where endpoint = ? and user_id <> ?)").run(endpoint, me.id);
  c.db.prepare(`insert into push_subscriptions (user_id, endpoint, p256dh, auth, label, created_at) values (?, ?, ?, ?, ?, ?)
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
      label = excluded.label, created_at = excluded.created_at, last_success_at = null`)
    .run(me.id, endpoint, keys.p256dh, keys.auth, cleanLabel(input.label), now);
  c.db.prepare(`delete from push_subscriptions where user_id = ? and id not in
    (select id from push_subscriptions where user_id = ? order by created_at desc, id desc limit ?)`).run(me.id, me.id, MAX_DEVICES);
  return pushView(c);
}

/** Forgets one of her devices, by its id (her list) or its address (this browser turning itself off). Never another's. */
export function removePush(c: Ctx, input: unknown): PushView {
  const me = requireSession(c.actor);
  if (isObject(input) && Number.isSafeInteger(input.id)) c.db.prepare("delete from push_subscriptions where id = ? and user_id = ?").run(input.id as number, me.id);
  else if (isObject(input) && typeof input.endpoint === "string" && input.endpoint.length <= 1000) c.db.prepare("delete from push_subscriptions where endpoint = ? and user_id = ?").run(input.endpoint, me.id);
  else throw bad("device");
  return pushView(c);
}

/** Stores her push choice for one group: `{ group, push }`. A group that never pushes, or isn't sent yet, is refused. */
export function setPushPref(c: Ctx, input: unknown, now = Date.now()): PushView {
  if (!isObject(input) || !isGroup(input.group) || typeof input.push !== "boolean") throw bad("choice");
  const group = input.group;
  const me = isAdminGroup(group) ? requireAdmin(c.db, c.actor) : requireMember(c.db, c.actor);
  if (!pushable(group)) throw bad("choice");
  c.db.prepare(`insert into notification_prefs (user_id, grp, push, updated_at) values (?, ?, ?, ?)
    on conflict (user_id, grp) do update set push = excluded.push, updated_at = excluded.updated_at`).run(me.id, group, input.push ? 1 : 0, now);
  return pushView(c);
}
