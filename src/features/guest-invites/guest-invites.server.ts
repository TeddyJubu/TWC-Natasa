// Server-only: Bring a guest (task SYE-70; the Tiers spec §2, §3 and §6). A member whose tier has it (`bringGuest`,
// src/server/entitlements.ts; admins too) invites one friend by name and email to an upcoming event that welcomes a
// guest (GUEST_KINDS in guest-invites.ts): one invitation per member per event, one per guest per event, and only a
// guest's first visit, which is the free one (§3), so an address that has accepted before is not invited again; each
// counted in the database. The friend gets one email (the outbox) with a personal link: a member_links row of purpose
// 'guest' minted for the inviting member, only its SHA-256 kept (as the review and Spotlight links), which opens while
// that member is still approved, the invitation is waiting and the event has not started. She reads the guest waiver
// and accepts it, which stores when and the waiver's words, and RSVPs her Going through Cal (rsvpInvitedGuest: the
// owner endpoint and her confirmation with her own RSVP link, as for a guest an admin adds).
// The waiver is an admin's plain text (/admin/guests). While it is empty the whole feature is off and says nothing:
// no invitation is offered, sent or accepted, and an invitation's link opens nothing.
import { randomBytes } from "node:crypto";
import type { Ctx } from "@/server/context.server";
import { now, tx, type DB } from "@/server/db";
import { appUrl } from "@/server/email";
import { logAudit } from "@/server/audit-log";
import { firstName, notify, oneLine } from "@/server/notify";
import { AccessError, isMember, requireAdmin, requireMember, type SignedIn } from "@/server/guard";
import { requireFeature, standingOf } from "@/server/entitlements";
import { replays } from "@/server/replays";
import { HttpError, rateLimit } from "@/server/request";
import { bad, isObject, str } from "@/server/validate";
import { activeLink, hashToken } from "@/features/member-links/member-links.server";
import { invitedEvent, invitedGuestComing, rsvpInvitedGuest } from "@/features/cal/cal.server";
import { formatRange } from "@/features/cal/time";
import { isEmail, type CalEvent } from "@/features/cal/types";
import { lockedWording, type Benefits } from "@/features/membership/plans";
import {
  GUEST_NAME_MAX, INVALID_INVITE, WAIVER_MAX, kindWelcomesGuest,
  type AdminGuestWaiver, type BringGuestView, type GuestInviteView,
} from "./guest-invites";
import { tellGuestAccepted } from "@/features/notifications/tell.server";

const OFF: BringGuestView = { state: "off" };
const NOT_FOR_GUESTS = "This event doesn’t take an invited guest.";
const topic = (id: string) => `guest-invite:${id}`;
const invalid = () => new HttpError(INVALID_INVITE, 404);

/** The waiver as the admin wrote it; "" while there is none, which turns the feature off. */
export const guestWaiver = (db: DB): string =>
  ((db.prepare("select body from guest_waiver where id = 1").get() as { body: string } | undefined)?.body ?? "").trim();

const eventUidOf = (input: unknown) => {
  const uid = str(isObject(input) ? input.eventUid : undefined, "event", 64);
  if (!/^[\w-]+$/.test(uid)) throw bad("event");
  return uid;
};

/**
 * Her benefits for this feature: an admin is not limited (Business's events), an account with no standing has none.
 * An admin whose own profile isn't approved has none either: her guest's link opens only while its member is approved.
 */
function benefitsOf(db: DB, me: SignedIn): Benefits | null {
  const s = standingOf(db, me);
  return s.kind === "admin" ? (isMember(db, me.id) ? "business" : null) : s.kind === "member" ? s.benefits : null;
}

/** Whether the event can take her guest now: upcoming, scheduled, RSVPs here, not ticketed, a kind her plan covers. */
const welcomes = (event: CalEvent, benefits: Benefits, at = Date.now()) =>
  event.status === "SCHEDULED" && Date.parse(event.startTime) > at && !event.rsvp && event.access?.kind !== "ticketed"
  && kindWelcomesGuest(benefits, event);
const full = (event: CalEvent) => event.capacity != null && event.spotsLeft != null && event.spotsLeft < 1;

type Invitation = { id: string; member_id: string; link_id: string | null; event_uid: string; guest_name: string; guest_email: string; accepted_at: string | null };
const mine = (db: DB, memberId: string, uid: string) =>
  db.prepare("select id, member_id, link_id, event_uid, guest_name, guest_email, accepted_at from guest_invitations where member_id = ? and event_uid = ?")
    .get(memberId, uid) as Invitation | undefined;

/** The event page's Bring a guest for whoever is reading: never a refusal, `off` for anyone it says nothing to. */
export async function bringGuestView({ db, actor }: Ctx, input: unknown): Promise<BringGuestView> {
  const uid = eventUidOf(input);
  if (!actor || !guestWaiver(db)) return OFF;
  const benefits = benefitsOf(db, actor);
  if (!benefits) return OFF;
  const event = await invitedEvent(db, uid).catch(() => null);
  if (!event) return OFF;
  const invited = mine(db, actor.id, uid);
  if (invited) {
    return { state: "invited", title: event.title, guest: { name: invited.guest_name, email: invited.guest_email }, acceptedAt: invited.accepted_at, ...(event.status === "CANCELLED" ? { cancelled: true as const } : {}) };
  }
  // A Guest-tier account sees what a Member gets where a Member could bring one; elsewhere nothing.
  if (benefits === "guest") {
    return welcomes(event, "member") ? { state: "locked", locked: lockedWording("member", "bringGuest") } : OFF;
  }
  return welcomes(event, benefits) && !full(event) ? { state: "open", title: event.title } : OFF;
}

/** One answer for every address that can't be invited, so the form tells no one who is a member, or who came before. */
const NOT_INVITABLE = "We can’t send an invitation to that address for this event. A friend who’s been to a gathering before, or is already a member, can RSVP or join herself.";

/** The refusals the database can answer, checked before Cal is asked and again inside the transaction. */
function refuseFromRows(db: DB, me: SignedIn, uid: string, email: string) {
  if (mine(db, me.id, uid)) throw new AccessError("You’ve already invited a guest to this event.", 409, "ALREADY_INVITED");
  // One still waiting from a member no longer approved doesn't count: its link opens nothing.
  const taken = db.prepare(`select 1 from guest_invitations g join profiles p on p.id = g.member_id
      where g.event_uid = ? and g.guest_email = ? and (g.accepted_at is not null or p.status = 'approved')`).get(uid, email)
    || db.prepare("select 1 from guest_invitations where guest_email = ? and accepted_at is not null").get(email)
    || db.prepare(`select 1 from "user" u join profiles p on p.id = u.id where lower(trim(u.email)) = ? and p.status = 'approved'`).get(email);
  if (taken) throw new AccessError(NOT_INVITABLE, 409, "NOT_INVITABLE");
}

/** The invitation email: who invites her, to what and when, and her link. Never the member's address. */
export function invitationEmail(member: string, guest: string, event: CalEvent, url: string) {
  const who = oneLine(member) || "A member";
  const where = event.location?.trim();
  return {
    subject: oneLine(`${who} invited you to ${event.title}`).slice(0, 300),
    text: [
      `Hi ${firstName(guest)},`,
      `${who}, a member of The Women's Collective, has invited you as her guest to ${oneLine(event.title)}.`,
      `When: ${formatRange(event.startTime, event.endTime, event.timeZone, "en-US")}${where ? `\nWhere: ${oneLine(where)}` : ""}`,
      `Your first visit is free. To come, open your invitation, read the guest waiver and accept it:\n${url}\nIt works once, until the event starts.`,
      "You’re getting this because a member gave this address to invite you. If you don’t know her, you can ignore it.",
      "The Women's Collective\n",
    ].join("\n\n"),
  };
}

/** Invitations one member may send in 24 hours, withdrawn ones included (counted from the audit log, so a restart keeps it). */
export const INVITES_PER_DAY = 10;
const sentToday = (db: DB, memberId: string) => (db.prepare("select count(*) as n from audit_log where kind = 'guest.invited' and actor_id = ? and at > ?")
  .get(memberId, new Date(Date.now() - 86_400_000).toISOString()) as { n: number }).n;

/** Invites one guest to one event: `{ eventUid, name, email }`. Members whose tier has it, and admins. */
export async function inviteGuest({ db, actor }: Ctx, input: unknown): Promise<BringGuestView> {
  const me = requireFeature(db, actor, "bringGuest");
  if (!benefitsOf(db, me)) throw new AccessError("Your own profile needs approving before you can invite a guest.", 409, "NOT_APPROVED");
  if (!isObject(input)) throw bad("invitation");
  const uid = eventUidOf(input);
  const name = oneLine(str(input.name, "name", 1000));
  if (!name || [...name].length > GUEST_NAME_MAX) throw new AccessError(`Please give her name, up to ${GUEST_NAME_MAX} characters.`, 400);
  const email = str(input.email, "email", 1000).trim().toLowerCase();
  if (!isEmail(email)) throw new AccessError("Please enter a valid email.", 400);
  if (!guestWaiver(db)) throw new AccessError(NOT_FOR_GUESTS, 409, "NOT_FOR_GUESTS");
  if (email === me.email.trim().toLowerCase()) throw new AccessError("That’s your own address: invite a friend.", 400);
  if (sentToday(db, me.id) >= INVITES_PER_DAY) throw new AccessError("You’ve sent today’s invitations. Please try again tomorrow.", 409, "RATE_LIMITED");
  refuseFromRows(db, me, uid, email);
  const event = await invitedEvent(db, uid);
  if (!welcomes(event, benefitsOf(db, me) ?? "guest")) throw new AccessError(NOT_FOR_GUESTS, 409, "NOT_FOR_GUESTS");
  if (full(event)) throw new AccessError("This event is full.", 409, "EVENT_FULL");
  const token = randomBytes(32).toString("base64url");
  const member = (db.prepare("select full_name from profiles where id = ?").get(me.id) as { full_name: string } | undefined)?.full_name ?? "";
  tx(db, () => {
    // Again inside the transaction: another request may have landed while Cal was read.
    if (sentToday(db, me.id) >= INVITES_PER_DAY) throw new AccessError("You’ve sent today’s invitations. Please try again tomorrow.", 409, "RATE_LIMITED");
    refuseFromRows(db, me, uid, email);
    // What refuseFromRows let by: a dead invitation, which would hold the one place this guest has (the unique index).
    for (const dead of db.prepare("select id from guest_invitations where event_uid = ? and guest_email = ? and accepted_at is null").all(uid, email) as { id: string }[]) {
      db.prepare("delete from outbox where topic = ?").run(topic(dead.id));
      db.prepare("delete from guest_invitations where id = ?").run(dead.id);
    }
    const at = now();
    const link = db.prepare(`insert into member_links (member_id, purpose, token_hash, created_by, created_at, expires_at)
      values (?, 'guest', ?, ?, ?, ?) returning id`).get(me.id, hashToken(token), me.id, at, new Date(Date.parse(event.startTime)).toISOString()) as { id: string };
    const { id } = db.prepare(`insert into guest_invitations (member_id, link_id, event_uid, guest_name, guest_email, created_at)
      values (?, ?, ?, ?, ?, ?) returning id`).get(me.id, link.id, uid, name, email, at) as { id: string };
    notify(db, { kind: "guest.invitation", to: email, ...invitationEmail(member, name, event, `${appUrl()}/guest#token=${token}`), topic: topic(id), button: "Accept the invitation" });
    logAudit(db, { actor: me.id, kind: "guest.invited", subject: { type: "guest_invitation", id }, detail: { event: uid } });
  });
  return { state: "invited", title: event.title, guest: { name, email }, acceptedAt: null };
}

/**
 * Withdraws her invitation to an event while it waits: its link stops opening, an email not yet sent is never sent,
 * and the row goes, so she can invite someone else. An accepted one stays: the guest changes her answer by her own link.
 */
export function withdrawGuest({ db, actor }: Ctx, input: unknown): void {
  const me = requireMember(db, actor);
  const uid = eventUidOf(input);
  tx(db, () => {
    const invited = mine(db, me.id, uid);
    if (!invited || invited.accepted_at) throw new AccessError("There’s no waiting invitation to withdraw.", 404);
    const at = now();
    if (invited.link_id) db.prepare("update member_links set expires_at = ? where id = ? and used_at is null").run(at, invited.link_id);
    // Sent or not: the mail names her, and with the invitation gone nothing else would find it for erasure.
    db.prepare("delete from outbox where topic = ?").run(topic(invited.id));
    db.prepare("delete from guest_invitations where id = ?").run(invited.id);
    logAudit(db, { actor: me.id, kind: "guest.withdrawn", subject: { type: "guest_invitation", id: invited.id }, detail: { event: uid } });
  });
}

/** The waiting invitation behind a guest link, while its member is approved and the link is live. */
function waiting(db: DB, token: unknown): Invitation | undefined {
  const link = activeLink(db, token, "guest");
  if (!link) return undefined;
  return db.prepare("select id, member_id, link_id, event_uid, guest_name, guest_email, accepted_at from guest_invitations where link_id = ? and accepted_at is null")
    .get(link.id) as Invitation | undefined;
}

// Per client: what a guest link opens and accepts, one limit for both.
const linkLimit = rateLimit(30, 10 * 60_000);
const limited = (client: string) => {
  if (!linkLimit(client)) throw new HttpError("Too many tries from here. Please try again later.", 429);
};

/** The event, or null when Cal has none by that uid. A Cal that isn't answering says so: the invitation is still good. */
const eventOf = (db: DB, uid: string) => invitedEvent(db, uid).catch((error: unknown) => {
  if (error instanceof HttpError && error.status === 404) return null;
  throw error;
});

/** What a guest's link opens (no session; the link is the credential): null for anything that doesn't open. */
export async function openGuestInvite({ db }: Ctx, input: unknown, client: string): Promise<GuestInviteView | null> {
  limited(client);
  const invited = waiting(db, isObject(input) ? input.token : undefined);
  const waiver = guestWaiver(db);
  if (!invited || !waiver) return null;
  const event = await eventOf(db, invited.event_uid);
  // An event that has since moved its RSVPs elsewhere, or turned ticketed, takes no invited guest here either.
  if (!event || !welcomes(event, "business")) return null;
  const member = (db.prepare("select full_name from profiles where id = ?").get(invited.member_id) as { full_name: string }).full_name;
  const { title, startTime, endTime, timeZone, location } = event;
  return { guestName: invited.guest_name, memberName: oneLine(member) || "A member", event: { title, startTime, endTime, timeZone, location }, waiver };
}

/**
 * She accepts the waiver she read (`{ token, waiver }`: the words she was shown, refused when an admin has changed
 * them since) and is RSVP'd Going. The link is taken first, so two tabs accept once; a Cal refusal gives it back.
 */
export async function acceptGuestInvite(c: Ctx, input: unknown, client: string): Promise<{ emailed: boolean }> {
  limited(client);
  if (!isObject(input)) throw bad("invitation");
  return accepted(input.attempt, [String(input.token)], null, () => accept(c, input));
}

/** An acceptance whose answer was lost, pressed again from the same page, is answered as the first press was. */
const accepted = replays<Promise<{ emailed: boolean }>>();

async function accept({ db }: Ctx, input: Record<string, unknown>): Promise<{ emailed: boolean }> {
  const invited = waiting(db, input.token);
  const waiver = guestWaiver(db);
  if (!invited || !waiver) throw invalid();
  if (typeof input.waiver !== "string" || input.waiver.trim() !== waiver) {
    throw new HttpError("The waiver has changed since you opened it. Read it again, then accept.", 409, "WAIVER_CHANGED");
  }
  const event = await eventOf(db, invited.event_uid);
  if (!event || !welcomes(event, "business")) throw invalid();
  // A seat she already holds (an RSVP of her own) is hers to keep, however full it is.
  if (full(event) && !(await invitedGuestComing(invited.event_uid, invited.guest_email).catch(() => false))) throw new HttpError("This event is full now. Ask the member who invited you about the next one.", 409, "EVENT_FULL");
  const at = now();
  // Everything checked before Cal was read is checked again here, where nothing can land between check and write:
  // the waiver she read, her member still approved (activeLink), and no first visit taken meanwhile by another link.
  tx(db, () => {
    if (!waiting(db, input.token) || guestWaiver(db) !== waiver) throw invalid();
    if (db.prepare("select 1 from guest_invitations where guest_email = ? and accepted_at is not null").get(invited.guest_email)) throw invalid();
    const used = db.prepare("update member_links set used_at = ? where id = ? and used_at is null and expires_at > ?").run(at, invited.link_id, at).changes;
    if (!used) throw invalid();
    db.prepare("update guest_invitations set accepted_at = ?, waiver = ? where id = ? and accepted_at is null").run(at, waiver, invited.id);
  });
  let result: { emailed: boolean };
  try {
    result = await rsvpInvitedGuest(db, invited.event_uid, { name: invited.guest_name, email: invited.guest_email });
  } catch (error) {
    // A timeout may still have landed: when Cal has her now, her acceptance stands. Otherwise the link and her free
    // visit are given back, so she can try again (a retry keeps an answer that landed meanwhile).
    // Only an answer that never came (a timeout, Cal unavailable) may have landed; a refusal (4xx) wrote nothing.
    const unknown = !(error instanceof HttpError) || error.status >= 500;
    if (unknown && await invitedGuestComing(invited.event_uid, invited.guest_email).catch(() => false)) {
      tx(db, () => {
        logAudit(db, { actor: null, kind: "guest.accepted", subject: { type: "guest_invitation", id: invited.id }, detail: { event: invited.event_uid, member: invited.member_id } });
        tellGuestAccepted(db, invited, event.title);
      });
      return { emailed: false };
    }
    tx(db, () => {
      db.prepare("update member_links set used_at = null where id = ? and used_at = ?").run(invited.link_id, at);
      db.prepare("update guest_invitations set accepted_at = null, waiver = null where id = ? and accepted_at = ?").run(invited.id, at);
    });
    throw error;
  }
  tx(db, () => {
    logAudit(db, { actor: null, kind: "guest.accepted", subject: { type: "guest_invitation", id: invited.id }, detail: { event: invited.event_uid, member: invited.member_id } });
    // Her member and the admins hear of it (TWCN-19).
    tellGuestAccepted(db, invited, event.title);
  });
  return result;
}

// ---------- Admin ----------

/** The waiver as saved, and how many invitations are waiting or accepted. */
export function adminGuestWaiver({ db, actor }: Ctx): AdminGuestWaiver {
  requireAdmin(db, actor);
  const row = db.prepare("select body, updated_at from guest_waiver where id = 1").get() as { body: string; updated_at: string } | undefined;
  const counts = db.prepare("select count(*) as invited, count(accepted_at) as accepted from guest_invitations").get() as { invited: number; accepted: number };
  return { body: row?.body ?? "", updatedAt: row?.updated_at ?? null, invited: counts.invited, accepted: counts.accepted };
}

/**
 * Saves the waiver (`{ body, was? }`, plain text). `was` is the words her edit started from: refused when another admin
 * has saved others since, so neither's are lost unseen.
 * Emptying it turns Bring a guest off everywhere until it is written again.
 */
export function setGuestWaiver({ db, actor }: Ctx, input: unknown): AdminGuestWaiver {
  const me = requireAdmin(db, actor);
  if (!isObject(input) || typeof input.body !== "string") throw bad("waiver");
  const body = input.body.replace(/\r\n?/g, "\n").trim();
  if ([...body].length > WAIVER_MAX) throw new AccessError(`Please keep the waiver under ${WAIVER_MAX.toLocaleString("en-US")} characters.`, 400);
  const was = input.was === undefined ? null : String(input.was).replace(/\r\n?/g, "\n").trim();
  tx(db, () => {
    if (was !== null && was !== guestWaiver(db)) throw new AccessError("Another admin has saved the waiver since you opened it, so yours wasn’t saved.", 409, "STALE");
    db.prepare(`insert into guest_waiver (id, body, updated_by, updated_at) values (1, ?, ?, ?)
      on conflict (id) do update set body = excluded.body, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(body, me.id, now());
    logAudit(db, { actor: me.id, kind: "guest-waiver.saved", detail: { on: body !== "" } });
  });
  return adminGuestWaiver({ db, actor });
}
