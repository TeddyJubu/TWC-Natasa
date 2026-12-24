// Server-only: "Introduce me" (Nataša's Lexicon spec §5.6, §11; task SYE-59). From another member's profile, a member
// introduces her to a third member: one email, the same words to each of the two (each addressed to her alone, so
// neither address reaches the other; the profile links only for one whose tier reads profiles), through the outbox, and one referral row for the Connector badge to count.
// Only approved members whose tier has "Introduce me" (and admins) introduce, only listed members are introduced, and
// each introducer has her tier's daily allowance (src/server/entitlements.ts; admins none), counted in the database.
import type { Ctx } from "@/server/context.server";
import { tx } from "@/server/db";
import { AccessError } from "@/server/guard";
import { replays } from "@/server/replays";
import { allowance, requireFeature } from "@/server/entitlements";
import { reachOf, readsMember } from "@/server/reach";
import { LIMITS } from "@/features/membership/plans";
import { appUrl } from "@/server/email";
import { decide, firstName, notify, oneLine } from "@/server/notify";
import { bad, isObject } from "@/server/validate";
import { memberSlug } from "@/features/members/map";

export const NOTE_MAX = 280;
/** The outbox's limit on a subject (migration 0035). */
const SUBJECT_MAX = 300;
/** Introductions a Member or Business member may send in a day (LIMITS, next to the prices). */
export const PER_DAY = LIMITS.introductionsPerDay.member;
/** Days before the same two members can be introduced again, by anyone. */
export const PAIR_DAYS = 30;

const DAY_MS = 86_400_000;
type Member = { id: string; full_name: string; catalogue_number: number; email: string };

const listed = (c: Ctx, n: number) => c.db.prepare(
  `select p.id, p.full_name, p.catalogue_number, u.email from profiles p join "user" u on u.id = p.id
   where p.catalogue_number = ? and p.status = 'approved' and p.directory_visible = 1`,
).get(n) as Member | undefined;

const number = (v: unknown, what: string) => {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1) throw bad(what);
  return v;
};

const clip = (s: string, max: number) => [...s].length <= max ? s : `${[...s].slice(0, max - 1).join("")}…`;

/**
 * The email each of the two gets: names, the introducer's line, and both profile links when `withProfiles` (her tier
 * reads the directory, so the links open for her; both are listed); never an address.
 */
export function introductionEmail(by: string, a: Member, b: Member, note: string, withProfiles = true) {
  const [na, nb] = [firstName(a.full_name), firstName(b.full_name)];
  const link = (m: Member) => `${appUrl()}/members/${memberSlug({ name: m.full_name, catalogueNumber: m.catalogue_number })}`;
  const who = oneLine(by) || "A member";
  return {
    subject: clip(oneLine(`${who} would like you to meet: ${oneLine(a.full_name)} and ${oneLine(b.full_name)}`), SUBJECT_MAX),
    text: [
      `Hi ${na} and ${nb},`,
      `${who}, a member of The Women's Collective, thinks you two should meet.`,
      ...(note ? [`“${note}”`] : []),
      ...(withProfiles ? [`${oneLine(a.full_name)}: ${link(a)}\n${oneLine(b.full_name)}: ${link(b)}`] : []),
      withProfiles
        ? "We haven't shared your email addresses with each other. Say hi on each other's profile, or find each other at the next gathering."
        : "We haven't shared your email addresses with each other. Find each other at the next gathering.",
      "The Women's Collective\n",
    ].join("\n\n"),
  };
}

/**
 * An introduction before anything is stored: who makes it, the two members, her line and the email each gets. Refused
 * for who may introduce whom; the counted limits are `introduce`'s own.
 */
export function planIntroduction(c: Ctx, input: unknown) {
  const me = requireFeature(c.db, c.actor, "introductions");
  if (!isObject(input)) throw bad("introduction");
  const [na, nb] = [number(input.a, "member"), number(input.b, "member")];
  const raw = input.note ?? "";
  if (typeof raw !== "string") throw bad("note");
  const note = oneLine(raw);
  if ([...note].length > NOTE_MAX) throw new AccessError(`Please keep your note to ${NOTE_MAX} characters.`, 400);
  if (na === nb) throw new AccessError("Pick two different members to introduce.", 400);
  const [a, b] = [listed(c, na), listed(c, nb)];
  const reach = reachOf(c.db, me);
  if (!a || !b || !reach(a.id) || !reach(b.id)) throw new AccessError("We couldn’t find that member in the directory.", 404);
  if (a.id === me.id || b.id === me.id) throw new AccessError("You can’t introduce yourself. Say hi on her profile instead.", 400);
  const by = (c.db.prepare("select full_name from profiles where id = ?").get(me.id) as { full_name: string } | undefined)?.full_name ?? "";
  // Profile links only for a recipient they open for: a Guest-tier member reads no profiles, a Member only her own constellation's.
  const emails = [a, b].map((to) => ({ to, ...introductionEmail(by, a, b, note, [a, b].every((m) => readsMember(c.db, to, m.id))) }));
  return { me, by, a, b, note, emails };
}

/**
 * Introduces member `a` (the profile she is on) to member `b`, both by catalogue number, with an optional line.
 * Refused: a caller who is not an approved member or admin, a member who is not listed or is outside her reach, herself, the same member twice,
 * a caller whose tier lacks "Introduce me", more than her tier's daily allowance (LIMITS.introductionsPerDay; unlimited for an
 * admin), and two members introduced to each other within PAIR_DAYS.
 */
export function introduce(c: Ctx, input: unknown, now = Date.now()): { sent: true } {
  const plan = planIntroduction(c, input);
  return introduced((input as { attempt?: unknown }).attempt, [plan.me.id], [plan.a.id, plan.b.id, plan.note], () => sendIntroduction(c, plan, now));
}

/** One sent again because its answer was lost is the one already made, never refused as made recently. */
const introduced = replays<{ sent: true }>();

function sendIntroduction(c: Ctx, { me, a, b, emails }: ReturnType<typeof planIntroduction>, now: number): { sent: true } {
  tx(c.db, () => {
    const perDay = allowance(c.db, me, "introductionsPerDay");
    const since = new Date(now - DAY_MS).toISOString();
    const today = (c.db.prepare("select count(*) as n from referrals where introducer_id = ? and created_at > ?").get(me.id, since) as { n: number }).n;
    if (today >= perDay) throw new AccessError(`You can introduce ${perDay} pairs a day. Try again tomorrow.`, 409, "RATE_LIMITED");
    const pairSince = new Date(now - PAIR_DAYS * DAY_MS).toISOString();
    const pair = c.db.prepare(
      `select 1 from referrals where created_at > ? and ((member_a_id = ? and member_b_id = ?) or (member_a_id = ? and member_b_id = ?))`,
    ).get(pairSince, a.id, b.id, b.id, a.id);
    if (pair) throw new AccessError("They were introduced to each other recently.", 409);
    // An introduction is its two emails: if either of them turned these off (Account → Notifications), none is made.
    if ([a, b].some((to) => !decide(c.db, { kind: "message.introduction", to: to.email, userId: to.id }).send)) {
      throw new AccessError("One of them isn’t taking introductions by email right now.", 409, "NOT_TAKING");
    }
    const row = c.db.prepare("insert into referrals (introducer_id, member_a_id, member_b_id, created_at) values (?, ?, ?, ?) returning id")
      .get(me.id, a.id, b.id, new Date(now).toISOString()) as { id: number };
    for (const { to, ...mail } of emails) notify(c.db, { kind: "message.introduction", to: to.email, userId: to.id, person: (to === a ? b : a).full_name, ...mail, topic: `introduction:${row.id}` }, now);
  });
  return { sent: true };
}

/** The listed members within her reach whom she can introduce member `a` to: neither herself nor `a`, by name. */
export function introductionChoices(c: Ctx, input: unknown): { catalogueNumber: number; name: string; business: string }[] {
  const me = requireFeature(c.db, c.actor, "introductions");
  const a = number(isObject(input) ? input.a : undefined, "member");
  const reach = reachOf(c.db, me);
  return (c.db.prepare(
    `select id, catalogue_number, full_name, business from profiles
     where status = 'approved' and directory_visible = 1 and id <> ? and catalogue_number <> ? order by full_name, catalogue_number`,
  ).all(me.id, a) as { id: string; catalogue_number: number; full_name: string; business: string }[])
    .filter((r) => reach(r.id))
    .map((r) => ({ catalogueNumber: r.catalogue_number, name: r.full_name, business: r.business }));
}

/** Referrals she has logged (introductions she made), for the Connector badge. */
export const referralCount = (c: Ctx, memberId: string) =>
  (c.db.prepare("select count(*) as n from referrals where introducer_id = ?").get(memberId) as { n: number }).n;
