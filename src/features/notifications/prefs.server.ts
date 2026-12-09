// Server-only: Account → Notifications (TWCN-19; docs/agents/notifications.md). Her view of every group, read from the
// one default table (catalogue.ts) and her stored choices, as notify.ts reads them; setting a choice; and the
// one-click unsubscribe (POST /api/unsubscribe), whose signed link is its credential and which works signed out.
import { ADMIN_GROUPS, DEFAULTS, MEMBER_GROUPS, aboutOf, groupRings, isEmailMode, isGroup, isAdminGroup, isLive, modesOf, type EmailMode, type Group } from "./catalogue";
import type { Ctx } from "@/server/context.server";
import type { DB } from "@/server/db";
import { AccessError, hasAdminRole, isAdmin, isMember, requireAdmin, requireSession } from "@/server/guard";
import { tx } from "@/server/db";
import { clubInbox, emailChoice, inAppChoice, newNotificationsOn, setEmailChoice, setInAppChoice } from "@/server/notify";
import { retireHerWeeklyEmail } from "@/features/weekly/weekly-email.server";
import { checkSize, clientIp, HttpError, rateLimit, respond } from "@/server/request";
import { readUnsubscribeToken } from "@/server/unsubscribe";
import { bad, isObject } from "@/server/validate";
import type { GroupView, NotificationsView } from "./types";

/** Whether a group is always on for this reader: a required member group, or an admin money/system group with no club inbox. */
export const alwaysOn = (group: Group, inbox: boolean): boolean => !!DEFAULTS[group].required && !(isAdminGroup(group) && inbox);

function groupView(db: DB, userId: string, group: Group, inbox: boolean): GroupView {
  const d = DEFAULTS[group];
  const modes = modesOf(group, newNotificationsOn());
  const choice = emailChoice(db, userId, group, inbox);
  const stored = db.prepare("select email from notification_prefs where user_id = ? and grp = ?").get(userId, group) as { email: EmailMode | null } | undefined;
  const required = alwaysOn(group, inbox);
  return {
    group, label: d.label, about: aboutOf(group, newNotificationsOn()),
    required: required ? d.required!.reason : null,
    // A summary she chose while the summaries were on reads as "at once" while they are off, as notify() sends it.
    email: required ? "now" : modes.includes(choice) ? choice : "now",
    modes: required ? ["now"] : [...modes],
    chosen: !required && !!stored?.email,
    inApp: groupRings(group) ? inAppChoice(db, userId, group, inbox) : null,
  };
}

/**
 * Her page: the member groups the site sends today (required ones marked always on, with why); an admin's own groups
 * too; whether she is in (a pending or declined account gets only the required mail, and is shown only those).
 */
export function notificationsView({ db, actor }: Ctx): NotificationsView {
  const me = requireSession(actor);
  const inbox = clubInbox().length > 0;
  const member = isMember(db, me.id) || isAdmin(db, me);
  const on = newNotificationsOn();
  const groups = MEMBER_GROUPS.filter((g) => isLive(g, on) && (member || DEFAULTS[g].required));
  const admin = hasAdminRole(db, me.id);
  const newsletter = db.prepare("select consent from newsletter_subscribers where email = lower(trim(?))").get(me.email) as { consent: number | null } | undefined;
  return {
    member,
    groups: groups.map((g) => groupView(db, me.id, g, inbox)),
    admin: admin ? { clubInbox: inbox, groups: ADMIN_GROUPS.filter((g) => isLive(g, on)).map((g) => groupView(db, me.id, g, inbox)) } : null,
    newsletter: !newsletter ? "none" : newsletter.consent === 0 ? "off" : "on",
  };
}

/**
 * Stores one choice: `{ group, email }`, or `{ group, inApp }` for its bell. A required group, a group not yet sent, a
 * mode it doesn't offer, or a bell for a group the bell never shows is refused.
 */
export function setNotificationPref(c: Ctx, input: unknown, now = Date.now()): NotificationsView {
  const me = requireSession(c.actor);
  if (!isObject(input) || !isGroup(input.group)) throw bad("choice");
  const bell = "inApp" in input;
  if (bell ? typeof input.inApp !== "boolean" || "email" in input : !isEmailMode(input.email)) throw bad("choice");
  const group = input.group;
  const inbox = clubInbox().length > 0;
  if (isAdminGroup(group)) requireAdmin(c.db, c.actor);
  else if (!isMember(c.db, me.id) && !isAdmin(c.db, me)) throw new AccessError("Members choose these once they’re in.", 403);
  if (!isLive(group, newNotificationsOn())) throw bad("choice");
  if (alwaysOn(group, inbox)) throw new AccessError("These are always sent.", 409, "REQUIRED");
  if (bell) {
    if (!groupRings(group)) throw bad("choice");
    setInAppChoice(c.db, me.id, group, input.inApp as boolean, now);
    return notificationsView(c);
  }
  if (!modesOf(group, newNotificationsOn()).includes(input.email as EmailMode)) throw bad("choice");
  store(c.db, me.id, group, input.email as EmailMode, now);
  return notificationsView(c);
}

/** Her choice, stored; turning Community off also takes back a Monday email still waiting to go, as its own switch does. */
function store(db: DB, userId: string, group: Group, email: EmailMode, now: number) {
  tx(db, () => {
    setEmailChoice(db, userId, group, email, now);
    if (group === "community" && email === "off") retireHerWeeklyEmail(db, userId);
  });
}

/**
 * Turns one group's email off for the account a signed link names. Refused alike (404) for a forged, malformed or
 * stale link (an account gone): it says nothing about any address. A group that is always on can't be turned off.
 */
export function unsubscribe(db: DB, token: unknown, now = Date.now()): { label: string } {
  const named = readUnsubscribeToken(token);
  if (!named || !db.prepare(`select 1 from "user" where id = ?`).get(named.userId)) throw new AccessError("This link doesn’t work any more. Choose what we email you on your account.", 404);
  const inbox = clubInbox().length > 0;
  if (alwaysOn(named.group, inbox)) throw new AccessError("These emails are always sent.", 409, "REQUIRED");
  if (isAdminGroup(named.group) && !hasAdminRole(db, named.userId)) throw new AccessError("This link doesn’t work any more. Choose what we email you on your account.", 404);
  store(db, named.userId, named.group, "off", now);
  return { label: DEFAULTS[named.group].label };
}

/** 20 per client IP per 10 minutes: a person clicks once, and a mail provider posts once per mail. */
const limit = rateLimit(20, 10 * 60_000);

/**
 * POST /api/unsubscribe: a mail provider's RFC 8058 one-click (the link in the query, a form body saying
 * `List-Unsubscribe=One-Click`), or the /unsubscribe page (`{ t }` as JSON). No session is read: the link is the
 * credential. Size and the client's rate are checked before the body is read.
 */
export function unsubscribeRequest(db: DB, request: Request): Promise<Response> {
  return respond(async () => {
    checkSize(request, 2 * 1024);
    if (!limit(clientIp(request.headers))) throw new HttpError("Too many tries from here. Please try again later.", 429);
    const inQuery = new URL(request.url).searchParams.get("t");
    if (inQuery !== null) return unsubscribe(db, inQuery);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw bad("link");
    }
    return unsubscribe(db, isObject(body) ? body.t : undefined);
  });
}
