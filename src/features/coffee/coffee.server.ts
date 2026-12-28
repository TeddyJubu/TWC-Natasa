// Server-only: Book a coffee (Nataša's Lexicon spec §3 cover buttons, §9 "Find out what you share. Book a coffee.";
// task SYE-84). From another member's profile, a member asks her for a coffee: one email to that member through the
// outbox (topic `coffee:<id>`, set aside from her other mail's count like an introduction), with the asker's name,
// optional short line and her address to reply to, which the dialog tells her is shared, and the asker's profile link
// only when the member can open it (the asker listed and the member's tier reading the directory, `profileOpensFor`). One
// `coffee_requests` row (ids and the time) counts the asker's daily allowance (LIMITS.coffeeRequestsPerDay; admins
// none) and the pair's one request per PAIR_DAYS. Only members whose tier has `bookCoffee` ask, only listed members are
// asked, and both rows and mail go with either account (erasePerson).
import type { Ctx } from "@/server/context.server";
import { tx } from "@/server/db";
import { AccessError } from "@/server/guard";
import { replays } from "@/server/replays";
import { allowance, requireFeature } from "@/server/entitlements";
import { reachOf, readsMember } from "@/server/reach";
import { logAudit } from "@/server/audit-log";
import { appUrl } from "@/server/email";
import { decide, firstName, notify, oneLine } from "@/server/notify";
import { bad, isObject } from "@/server/validate";
import { memberSlug } from "@/features/members/map";

export const NOTE_MAX = 280;
/** Days before the same member can ask the same member again. */
export const PAIR_DAYS = 30;
const DAY_MS = 86_400_000;
type Member = { id: string; full_name: string; catalogue_number: number; email: string };

const listed = (c: Ctx, n: number) => c.db.prepare(
  `select p.id, p.full_name, p.catalogue_number, u.email from profiles p join "user" u on u.id = p.id
   where p.catalogue_number = ? and p.status = 'approved' and p.directory_visible = 1`,
).get(n) as Member | undefined;

const clip = (s: string, max: number) => ([...s].length <= max ? s : `${[...s].slice(0, max - 1).join("")}…`);

/**
 * Whether `reader` can open `owner`'s member page: the owner listed (approved, in the directory, with a number) and the
 * reader's plan and constellation reaching her, as /members/:slug decides. An email links a profile only then, never to a 404.
 */
export function profileOpensFor(c: Ctx, owner: { id: string }, reader: { id: string; email: string }): boolean {
  const row = c.db.prepare("select status, directory_visible, catalogue_number from profiles where id = ?").get(owner.id) as
    { status: string; directory_visible: number; catalogue_number: number | null } | undefined;
  return !!row && row.status === "approved" && row.directory_visible === 1 && row.catalogue_number !== null && readsMember(c.db, reader, owner.id);
}

/** The email she gets: who asks, her line, the address to reply to, and her profile when `withProfile` (she can open it). */
export function coffeeEmail(from: Member, to: Member, note: string, withProfile: boolean) {
  const who = oneLine(from.full_name) || "A member";
  const link = `${appUrl()}/members/${memberSlug({ name: from.full_name, catalogueNumber: from.catalogue_number })}`;
  return {
    subject: clip(oneLine(`${who} would like to meet you for a coffee`), 300),
    text: [
      `Hi ${firstName(to.full_name)},`,
      `${who}, a fellow member of The Women's Collective, would like to meet you for a coffee.`,
      ...(note ? [`“${note}”`] : []),
      ...(withProfile ? [`Her profile: ${link}`] : []),
      `To say yes or suggest a time, write to her at ${from.email}. She asked us to share her address with you; yours stays private until you reply.`,
      "The Women's Collective\n",
    ].join("\n\n"),
  };
}

/**
 * Asks member `member` (a catalogue number) for a coffee, with an optional one-line note. Refused: anyone not an
 * approved member or admin, a tier without Book a coffee, a member unlisted or outside her reach, herself, more than her daily allowance,
 * and the same pair within PAIR_DAYS.
 */
export function bookCoffee(c: Ctx, input: unknown, now = Date.now()): { sent: true } {
  const me = requireFeature(c.db, c.actor, "bookCoffee");
  if (!isObject(input)) throw bad("coffee");
  const n = input.member;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1) throw bad("member");
  const raw = input.note ?? "";
  if (typeof raw !== "string") throw bad("note");
  const note = oneLine(raw);
  if ([...note].length > NOTE_MAX) throw new AccessError(`Please keep your note to ${NOTE_MAX} characters.`, 400);
  const to = listed(c, n);
  if (!to || !reachOf(c.db, me)(to.id)) throw new AccessError("We couldn’t find that member in the directory.", 404);
  if (to.id === me.id) throw new AccessError("That’s your own profile.", 400);
  const from = c.db.prepare(`select p.id, p.full_name, p.catalogue_number, u.email from profiles p join "user" u on u.id = p.id where p.id = ?`)
    .get(me.id) as Member | undefined;
  if (!from) throw new AccessError("We couldn’t find your profile.", 404);
  return asked(input.attempt, [me.id], [to.id, note], () => ask(c, me, from, to, note, now));
}

/** One sent again because its answer was lost is the one already made, never refused as asked recently. */
const asked = replays<{ sent: true }>();

function ask(c: Ctx, me: ReturnType<typeof requireFeature>, from: Member, to: Member, note: string, now: number): { sent: true } {
  tx(c.db, () => {
    const perDay = allowance(c.db, me, "coffeeRequestsPerDay");
    const today = (c.db.prepare("select count(*) as n from coffee_requests where requester_id = ? and created_at > ?")
      .get(me.id, new Date(now - DAY_MS).toISOString()) as { n: number }).n;
    if (today >= perDay) throw new AccessError(`You can ask ${perDay} members for a coffee a day. Try again tomorrow.`, 409, "RATE_LIMITED");
    const pair = c.db.prepare("select 1 from coffee_requests where requester_id = ? and member_id = ? and created_at > ?")
      .get(me.id, to.id, new Date(now - PAIR_DAYS * DAY_MS).toISOString());
    if (pair) throw new AccessError(`You asked ${firstName(to.full_name)} for a coffee recently. Give her time to reply.`, 409, "ASKED_RECENTLY");
    // Email is how a request reaches her: one she turned off (Account → Notifications) is refused, never recorded as sent.
    if (!decide(c.db, { kind: "message.coffee", to: to.email, userId: to.id }).send) throw new AccessError(`${firstName(to.full_name)} isn’t taking coffee requests by email right now.`, 409, "NOT_TAKING");
    const row = c.db.prepare("insert into coffee_requests (requester_id, member_id, created_at) values (?, ?, ?) returning id")
      .get(me.id, to.id, new Date(now).toISOString()) as { id: number };
    notify(c.db, { kind: "message.coffee", to: to.email, userId: to.id, person: from.full_name, ...coffeeEmail(from, to, note, profileOpensFor(c, from, to)), topic: `coffee:${row.id}` }, now);
    logAudit(c.db, { actor: me.id, kind: "coffee.requested", subject: { type: "coffee_request", id: String(row.id) }, detail: { member: to.id } });
  });
  return { sent: true };
}
