// Server-only: the weekly Lexicon question (Nataša's spec §5.3 and §11, task SYE-55; migration 0044). An admin sets
// one question per week (a Monday in New York, this week or later); approved members and admins answer this week's in
// one tap (the admin's choices) or a short line, and may change or take back the answer until the week ends. Her answer
// is read under the Lexicon's own rule for the question's tab (canSee, lexicon.server.ts): only listed members' answers
// are shown to others, and only to a reader who may see that tab of hers, in the feed and on her profile alike.
import type { Ctx } from "@/server/context.server";
import { tx, type DB } from "@/server/db";
import { AccessError, isAdmin, requireAdmin, requireMember, type SignedIn } from "@/server/guard";
import { may, readsDirectory } from "@/server/entitlements";
import { areaNames, constellationOf, reachOf } from "@/server/reach";
import { lockedWording, tierHas } from "@/features/membership/plans";
import { bad, blank, isObject, oneOf } from "@/server/validate";
import { mediaUrl } from "@/server/media";
import { logAudit } from "@/server/audit-log";
import { retireHerWeeklyEmail, retireWeeklyEmail } from "./weekly-email.server";
import { catalogueFromSlug, memberSlug } from "@/features/members/map";
import { canSee, type Reader } from "@/features/lexicon/lexicon.server";
import { TABS, type Tier, type Visibility } from "@/features/lexicon/prompts";
import {
  FEED_ANSWERS, PROFILE_ANSWERS, WEEKLY_LIMITS, WEEKLY_TABS, addWeeks, isMonday, mondayOf,
  type AdminWeeks, type ProfileWeeklyAnswer, type WeeklyAnswerView, type WeeklyQuestion, type WeeklyTab,
} from "./weekly";

type QuestionRow = { week: string; question: string; tab: WeeklyTab; choices: string; updated_at: string };
type OwnerRow = { id: string; full_name: string; neighborhood: string | null; avatar_path: string | null; catalogue_number: number; tier: Tier };

const LISTED = "p.status = 'approved' and p.directory_visible = 1 and p.catalogue_number is not null";
/** How many weeks back the admin's list reaches. */
const PAST_WEEKS = 8;

const choicesOf = (json: string): string[] => {
  try {
    const list: unknown = JSON.parse(json);
    return Array.isArray(list) ? list.filter((c): c is string => typeof c === "string") : [];
  } catch {
    return [];
  }
};
const questionOf = (db: DB, week: string) =>
  db.prepare("select week, question, tab, choices, updated_at from weekly_questions where week = ?").get(week) as QuestionRow | undefined;
const answerCount = (db: DB, week: string) =>
  (db.prepare("select count(*) as n from weekly_answers where week = ?").get(week) as { n: number }).n;

/** The reader as the Lexicon reads her: her account, whether she is an admin, and her constellation. */
function readerOf(db: DB, me: SignedIn, admin: boolean): Reader {
  return { id: me.id, admin, con: constellationOf(db, me.id), reach: reachOf(db, me) };
}

/** Each owner's visibility for one tab: her own setting, or the tab's default. */
function tabVisibility(db: DB, ids: string[], tab: WeeklyTab): Map<string, Visibility> {
  const fallback = TABS.find((t) => t.id === tab)!.defaultVisibility;
  const out = new Map(ids.map((id): [string, Visibility] => [id, fallback]));
  if (!ids.length) return out;
  const rows = db.prepare(`select user_id, visibility from lexicon_tabs where tab = ? and user_id in (${ids.map(() => "?").join(", ")})`)
    .all(tab, ...ids) as { user_id: string; visibility: Visibility }[];
  for (const r of rows) out.set(r.user_id, r.visibility);
  return out;
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
/** One trimmed line of at most `max` characters; "" when blank, invisible characters alone included. */
function line(v: unknown, what: string, max: number): string {
  if (typeof v !== "string") throw bad(what);
  if (CONTROL.test(v)) throw new AccessError(`Please remove the control characters from ${what}.`, 400);
  const t = v.trim().replace(/\s+/g, " ");
  if ([...t].length > max) throw new AccessError(`Please keep ${what} to ${max} characters.`, 400);
  return blank(t) ? "" : t;
}

/**
 * The answers to a question that this reader may see, newest first: only listed members', each under her own setting
 * for the question's tab. The reader's own is left out (her page shows it apart), or with `own` read as anyone's is,
 * so one she hides stays out.
 */
function answersSeen(db: DB, me: SignedIn, admin: boolean, q: QuestionRow, own = false): WeeklyAnswerView[] {
  const rows = db.prepare(
    `select w.user_id as id, w.answer, w.answered_at, p.full_name, p.neighborhood, p.avatar_path, p.catalogue_number, p.tier
     from weekly_answers w join profiles p on p.id = w.user_id
     where w.week = ? and (w.user_id <> ? or ?) and ${LISTED} order by w.answered_at desc, w.user_id`,
  ).all(q.week, me.id, own ? 1 : 0) as (OwnerRow & { answer: string; answered_at: string })[];
  const reader = readerOf(db, me, admin);
  const seen = tabVisibility(db, rows.map((r) => r.id), q.tab);
  const area = areaNames(db);
  return rows
    // A Guest's page is its cover to everyone but herself, so an answer from when she was a member isn't shown either.
    .filter((r) => (own || r.id === me.id || tierHas(r.tier, "fullProfile")) && seen.get(r.id) !== "hidden" && canSee(reader, { id: r.id, con: constellationOf(db, r.id) }, seen.get(r.id)!))
    .map((r) => ({
      slug: memberSlug({ name: r.full_name, catalogueNumber: r.catalogue_number })!,
      name: r.full_name || "A member",
      area: area(r.id),
      image: mediaUrl("avatars", r.avatar_path),
      answer: r.answer,
      answeredAt: r.answered_at,
      removable: admin,
    }));
}

// ---------- Members: this week's question ----------

/** This week's question as she sees it, or null when none is set. Approved members and admins. */
export function weeklyQuestion({ db, actor }: Ctx): WeeklyQuestion | null {
  const me = requireMember(db, actor);
  const q = questionOf(db, mondayOf());
  if (!q) return null;
  const admin = isAdmin(db, me);
  const mine = db.prepare("select answer from weekly_answers where week = ? and user_id = ?").get(q.week, me.id) as { answer: string } | undefined;
  const answers = answersSeen(db, me, admin, q).slice(0, FEED_ANSWERS);
  const listed = !!db.prepare(`select 1 from profiles p where p.id = ? and ${LISTED}`).get(me.id);
  return { week: q.week, question: q.question, tab: q.tab, choices: choicesOf(q.choices), mine: mine?.answer ?? null, answers, revision: q.updated_at, listed, canAnswer: may(db, me, "weeklyAnswer") };
}

/**
 * Her answer to this week's question: one of its choices when it has them, otherwise a short line; null or "" takes
 * it back. Only this week's question takes answers, and only against the wording she was shown (`revision`; taking an
 * answer back needs none). Returns the question as she now sees it.
 */
export function answerWeekly(c: Ctx, input: unknown): WeeklyQuestion | null {
  const me = requireMember(c.db, c.actor);
  // Answering is a Lexicon answer on her profile, which the guest tier doesn't have (Lexicon §8); taking one back isn't.
  const answering = isObject(input) && typeof input.answer === "string" && input.answer.trim() !== "";
  if (answering && !may(c.db, me, "weeklyAnswer")) throw new AccessError(lockedWording("member", "weeklyAnswer"), 403, "TIER_LOCKED");
  if (!isObject(input) || (input.answer !== null && typeof input.answer !== "string")) throw bad("answer");
  const week = isObject(input) && typeof input.week === "string" ? input.week : undefined;
  const q = questionOf(c.db, mondayOf());
  // A page left open over Sunday night answers last week's question: refused, so she sees the new one.
  if (!q || (week !== undefined && week !== q.week)) throw new AccessError("That question has closed. Here’s this week’s.", 409, "WEEK_CLOSED");
  const answer = input.answer === null ? "" : line(input.answer, "your answer", WEEKLY_LIMITS.answer);
  // Something typed that nobody could see: never read as taking her answer back.
  if (answering && !answer) throw new AccessError("Write an answer first.", 400);
  if (answer && input.revision !== q.updated_at) throw new AccessError("The question has just been reworded. Here’s the new wording.", 409, "QUESTION_CHANGED");
  const choices = choicesOf(q.choices);
  if (answer && choices.length && !choices.includes(answer)) throw bad("answer");
  if (!answer) c.db.prepare("delete from weekly_answers where week = ? and user_id = ?").run(q.week, me.id);
  else tx(c.db, () => {
    c.db.prepare(
      `insert into weekly_answers (week, user_id, answer) values (?, ?, ?)
       on conflict (week, user_id) do update set answer = excluded.answer, answered_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    ).run(q.week, me.id, answer);
    // She has answered: this week's Monday email, if it is still waiting, no longer holds.
    retireHerWeeklyEmail(c.db, me.id, q.week);
  });
  return weeklyQuestion(c);
}

// ---------- Her profile ----------

/**
 * Her answers to this and past weeks' questions as this reader may see them, newest first: the read model the profile
 * page renders. Empty for a reader who may not read members, an owner who is not listed (her own page aside), and each
 * answer whose question's tab the reader may not see.
 */
export function profileWeekly({ db, actor }: Ctx, slug: string): ProfileWeeklyAnswer[] {
  if (!actor) return [];
  const admin = isAdmin(db, actor);
  if (!admin && !db.prepare("select 1 from profiles where id = ? and status = 'approved'").get(actor.id)) return [];
  const n = catalogueFromSlug(slug);
  if (n === null) return [];
  const owner = db.prepare(`select id, tier from profiles p where p.catalogue_number = ? and p.status = 'approved' and (p.directory_visible = 1 or p.id = ?)`)
    .get(n, actor.id) as { id: string; tier: Tier } | undefined;
  if (!owner || (owner.id !== actor.id && (!readsDirectory(db, actor) || !tierHas(owner.tier, "fullProfile")))) return [];
  const rows = db.prepare(
    `select q.week, q.question, q.tab, w.answer from weekly_answers w join weekly_questions q on q.week = w.week
     where w.user_id = ? and q.week <= ? order by q.week desc`,
  ).all(owner.id, mondayOf()) as (QuestionRow & { answer: string })[];
  const reader = readerOf(db, actor, admin);
  const con = constellationOf(db, owner.id);
  const byTab = new Map(WEEKLY_TABS.map((t) => [t, tabVisibility(db, [owner.id], t).get(owner.id)!]));
  return rows
    .filter((r) => canSee(reader, { id: owner.id, con }, byTab.get(r.tab)!))
    .slice(0, PROFILE_ANSWERS)
    .map((r) => ({ week: r.week, question: r.question, answer: r.answer, tab: r.tab }));
}

// ---------- Admins ----------

/** The last few weeks and every week set ahead, newest first, each with how many members answered. */
export function adminWeeks({ db, actor }: Ctx): AdminWeeks {
  requireAdmin(db, actor);
  const current = mondayOf();
  const rows = db.prepare(
    `select q.week, q.question, q.tab, q.choices, q.updated_at as saved, (select count(*) from weekly_answers w where w.week = q.week) as answers
     from weekly_questions q where q.week >= ? order by q.week desc`,
  ).all(addWeeks(current, -PAST_WEEKS)) as (QuestionRow & { answers: number; saved: string })[];
  return {
    current,
    weeks: rows.map((r) => ({
      week: r.week, question: r.question, tab: r.tab, choices: choicesOf(r.choices), answers: r.answers,
      current: r.week === current, editable: r.week >= current && r.answers === 0, saved: r.saved,
    })),
  };
}

/**
 * One week's answers (this week's when none is named) as the feed and the profiles show them to an admin: an answer
 * its member hides, or an unlisted member's, is left out, so there can be fewer than adminWeeks counts.
 */
export function adminWeeklyAnswers({ db, actor }: Ctx, input: unknown): { week: string; question: string; tab: WeeklyTab; choices: string[]; answers: WeeklyAnswerView[] } {
  const me = requireAdmin(db, actor);
  const week = (isObject(input) ? input.week : undefined) ?? mondayOf();
  if (typeof week !== "string" || !isMonday(week)) throw new AccessError("Name the week by its Monday, as YYYY-MM-DD.", 400);
  const q = questionOf(db, week);
  if (!q) throw new AccessError(`No weekly question is set for the week of ${week}.`, 404);
  return { week: q.week, question: q.question, tab: q.tab, choices: choicesOf(q.choices), answers: answersSeen(db, me, true, q, true) };
}

/**
 * Sets (or rewords, before anyone has answered) the question for this week or a later Monday. Refused once a member
 * has answered: her answer would then sit under words she never saw. One audit_log row (`weekly.question.set`).
 */
export function setWeeklyQuestion({ db, actor }: Ctx, input: unknown): AdminWeeks {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("question");
  for (const key of Object.keys(input)) if (!["week", "question", "tab", "choices", "was"].includes(key)) throw bad(key);
  const week = typeof input.week === "string" && isMonday(input.week) ? input.week : null;
  if (!week) throw new AccessError("Pick a Monday for the question’s week.", 400);
  if (week < mondayOf()) throw new AccessError("That week has passed. Pick this week or a later one.", 400);
  const question = line(input.question, "the question", WEEKLY_LIMITS.question);
  if (!question) throw new AccessError("Write the question.", 400);
  const tab = oneOf(input.tab ?? "fun", WEEKLY_TABS, "tab");
  if (input.choices !== undefined && !Array.isArray(input.choices)) throw bad("choices");
  const choices = ((input.choices as unknown[] | undefined) ?? []).map((v) => line(v, "each choice", WEEKLY_LIMITS.choice)).filter(Boolean);
  if (choices.length > WEEKLY_LIMITS.choices) throw new AccessError(`Up to ${WEEKLY_LIMITS.choices} choices.`, 400);
  if (choices.length === 1) throw new AccessError("Give at least two choices, or none for a short written answer.", 400);
  if (new Set(choices.map((x) => x.toLowerCase())).size !== choices.length) throw new AccessError("Each choice must be different.", 400);
  if (input.was !== undefined && input.was !== null && typeof input.was !== "string") throw bad("was");
  tx(db, () => {
    const existing = questionOf(db, week);
    const saved = (db.prepare("select updated_at as at from weekly_questions where week = ?").get(week) as { at: string } | undefined)?.at ?? null;
    if (input.was !== undefined && input.was !== saved) {
      throw new AccessError(existing ? `This week’s question has changed since you opened it. It is now “${existing.question}”, so yours wasn’t saved. Press Edit on it below to change it.` : "This week’s question has been removed since you opened it, so yours wasn’t saved. Press Clear to write a new one.", 409, "STALE");
    }
    if (existing && answerCount(db, week) > 0) {
      throw new AccessError("Members have answered this week’s question already, so it can’t change.", 409, "ANSWERED");
    }
    // Saved again as it stands: nothing changed, so nothing is logged and the waiting Monday email stays.
    if (existing && existing.question === question && existing.tab === tab && existing.choices === JSON.stringify(choices)) return;
    db.prepare(
      `insert into weekly_questions (week, question, tab, choices, set_by) values (?, ?, ?, ?, ?)
       on conflict (week) do update set question = excluded.question, tab = excluded.tab, choices = excluded.choices,
         set_by = excluded.set_by, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    ).run(week, question, tab, JSON.stringify(choices), me.id);
    // A Monday email still waiting carries the old wording: it goes, and the next sweep sends the new one.
    if (existing) retireWeeklyEmail(db, { week });
    logAudit(db, { actor: me.id, kind: "weekly.question.set", subject: { type: "weekly_question", id: week }, detail: { tab, choices: choices.length, changed: !!existing } });
  });
  return adminWeeks({ db, actor });
}

/**
 * Removes a week's question and every answer to it; refused without `confirm: true`, and when `answers` (the count the
 * admin confirmed) is given and more have come in since. One audit_log row.
 */
export function removeWeeklyQuestion({ db, actor }: Ctx, input: unknown): AdminWeeks {
  const me = requireAdmin(db, actor);
  if (!isObject(input) || typeof input.week !== "string") throw bad("week");
  if (input.confirm !== true) throw new AccessError("Confirm removing the question and its answers.", 400);
  const week = input.week;
  tx(db, () => {
    if (!questionOf(db, week)) throw new AccessError("That question has been removed already.", 404);
    const answers = answerCount(db, week);
    if (typeof input.answers === "number" && answers > input.answers) {
      throw new AccessError(`Members have answered since: ${answers} answers would go. Check and remove it again.`, 409, "ANSWERED");
    }
    db.prepare("delete from weekly_questions where week = ?").run(week);
    retireWeeklyEmail(db, { week });
    logAudit(db, { actor: me.id, kind: "weekly.question.removed", subject: { type: "weekly_question", id: week }, detail: { answers } });
  });
  return adminWeeks({ db, actor });
}

/** Removes one member's answer to a week's question (an admin's moderation, as on the feed); refused without `confirm: true`. One audit_log row. */
export function removeWeeklyAnswer(c: Ctx, input: unknown): WeeklyQuestion | null {
  const me = requireAdmin(c.db, c.actor);
  if (!isObject(input) || typeof input.week !== "string" || typeof input.slug !== "string") throw bad("answer");
  if (input.confirm !== true) throw new AccessError("Confirm removing her answer.", 400);
  const n = catalogueFromSlug(input.slug);
  const owner = n === null ? undefined : c.db.prepare("select id from profiles where catalogue_number = ?").get(n) as { id: string } | undefined;
  const week = input.week;
  tx(c.db, () => {
    const gone = owner && c.db.prepare("delete from weekly_answers where week = ? and user_id = ?").run(week, owner.id).changes > 0;
    if (!gone) throw new AccessError("That answer has been removed already.", 404);
    logAudit(c.db, { actor: me.id, kind: "weekly.answer.removed", subject: { type: "member", id: owner.id }, detail: { week } });
  });
  return weeklyQuestion(c);
}
