// Server-only: the Lexicon's badges (§7, task SYE-64). Read under the directory's rule (lexicon.server.ts): only approved
// members and admins read anyone's badges, and only for listed members (approved, directory switch on), plus the reader
// herself. The badges an admin sets with their own tables, Star of the Month (migration 0050) and the awarded ones
// (migration 0059's member_badges: Collaborator, Host, Wellness Champion), go through requireAdmin and are logged in
// audit_log with the change, in one transaction.
import type { Ctx } from "@/server/context.server";
import { tx } from "@/server/db";
import { AccessError, isAdmin, isMember, requireAdmin, requireSession } from "@/server/guard";
import { bad, isObject } from "@/server/validate";
import { logAudit } from "@/server/audit-log";
import { readsDirectory } from "@/server/entitlements";
import { reachOf } from "@/server/reach";
import { AWARDED, badgesFor, clubMonth, isAwardedBadge, isMonth, type AwardedBadge, type AwardedByMember, type BadgeId, type BadgesByCard, type StarOfTheMonth } from "./rules";

type Row = { id: string; catalogue_number: number; founding: number; ambassador: number; referrals: number; articles: number };
/** The facts behind a member's badges: her flags, the introductions she made (`referrals`) and her published articles. */
const FACTS = `select p.id, p.catalogue_number, p.founding, p.ambassador, p.status,
      (select count(*) from referrals r where r.introducer_id = p.id) as referrals,
      (select count(*) from articles a where a.author_id = p.id and a.status = 'published') as articles
    from profiles p`;

/** The badges of every listed member within her reach (a Member's own constellation), by card key; {} for a signed-in account that may not read members, and only her own for a tier without the directory (Guest). */
export function memberBadges({ db, actor }: Ctx, at: Date = new Date()): BadgesByCard {
  const me = requireSession(actor);
  if (!isAdmin(db, me) && !isMember(db, me.id)) return {};
  const reach = reachOf(db, me);
  const rows = (db.prepare(`${FACTS} where p.status = 'approved' and p.catalogue_number is not null and ((? = 1 and p.directory_visible = 1) or p.id = ?)`).all(readsDirectory(db, me) ? 1 : 0, me.id) as Row[])
    .filter((r) => reach(r.id));
  const star = (db.prepare("select user_id from star_of_the_month where month = ?").get(clubMonth(at)) as { user_id: string } | undefined)?.user_id;
  const awarded = awardedByMember(db);
  return Object.fromEntries(rows.map((r) => [`catalogue-${r.catalogue_number}`, badgesFor({
    founding: r.founding === 1, referrals: r.referrals, articles: r.articles, ambassador: r.ambassador === 1, starOfTheMonth: r.id === star, awarded: awarded[r.id] ?? [],
  })]));
}

/** Each member's awarded badges, by her id, in catalogue order: read by memberBadges and the admin's member list. */
export const awardedByMember = (db: Ctx["db"]): AwardedByMember => {
  const out: AwardedByMember = {};
  for (const { user_id, badge } of db.prepare("select user_id, badge from member_badges").all() as { user_id: string; badge: AwardedBadge }[]) (out[user_id] ??= []).push(badge);
  for (const list of Object.values(out)) list.sort((a, b) => AWARDED.indexOf(a) - AWARDED.indexOf(b));
  return out;
};

/**
 * Admins: award an approved member one of the AWARDED badges, or take it back (`awarded: false`). One audit_log row
 * (`member.badge`, the badge and whether it was given or taken) lands with the change; asking for what she already has
 * changes and logs nothing.
 */
export function setAwardedBadge({ db, actor }: Ctx, input: unknown): AwardedBadge[] {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("badge");
  for (const key of Object.keys(input)) if (!["id", "badge", "awarded"].includes(key)) throw bad(key);
  if (typeof input.id !== "string") throw bad("id");
  if (!isAwardedBadge(input.badge)) throw bad("badge");
  if (typeof input.awarded !== "boolean") throw bad("awarded");
  const { id, badge, awarded } = input;
  tx(db, () => {
    if (awarded && !db.prepare("select 1 from profiles where id = ? and status = 'approved'").get(id)) {
      throw new AccessError("Only an approved member can be given a badge.", 409);
    }
    const changed = awarded
      ? db.prepare("insert into member_badges (user_id, badge, awarded_by) values (?, ?, ?) on conflict do nothing").run(id, badge, me.id).changes
      : db.prepare("delete from member_badges where user_id = ? and badge = ?").run(id, badge).changes;
    if (changed) logAudit(db, { actor: me.id, kind: "member.badge", subject: { type: "member", id }, detail: { badge, awarded } });
  });
  return awardedByMember(db)[id] ?? [];
}

export type MemberBadgeFacts = { id: string; badges: BadgeId[]; introductionsMade: number; publishedArticles: number; starMonths: string[] };

/**
 * Admins: one member's badges and the stored counts behind them, listed in the directory or not (Eve, SYE-82). Only an
 * approved member shows badges, as on every card; the counts are hers whatever her status.
 */
export function adminMemberBadges({ db, actor }: Ctx, input: unknown, at: Date = new Date()): MemberBadgeFacts {
  requireAdmin(db, actor);
  const id = isObject(input) && typeof input.id === "string" ? input.id : null;
  if (!id) throw bad("id");
  const r = db.prepare(`${FACTS} where p.id = ?`).get(id) as (Row & { status: string }) | undefined;
  if (!r) throw new AccessError("That member wasn’t found.", 404);
  const months = (db.prepare("select month from star_of_the_month where user_id = ? order by month desc").all(id) as { month: string }[]).map((m) => m.month);
  const badges = r.status === "approved"
    ? badgesFor({ founding: r.founding === 1, referrals: r.referrals, articles: r.articles, ambassador: r.ambassador === 1, starOfTheMonth: months.includes(clubMonth(at)), awarded: awardedByMember(db)[id] ?? [] })
    : [];
  return { id, badges, introductionsMade: r.referrals, publishedArticles: r.articles, starMonths: months };
}

/** Admins: up to the 24 latest stars named, newest first (a month ahead sorts first). */
export function starsOfTheMonth({ db, actor }: Ctx): StarOfTheMonth[] {
  requireAdmin(db, actor);
  return (db.prepare(`select s.month, s.user_id as id, p.full_name as name, p.catalogue_number as catalogueNumber
      from star_of_the_month s join profiles p on p.id = s.user_id order by s.month desc limit 24`).all() as StarOfTheMonth[]);
}

/**
 * Admins: name a month's star (`id`), or clear it (`id: null`). Only an approved member can be named. One audit_log row
 * (`member.star_of_the_month`, the month and who it named before) lands with the change.
 */
export function setStarOfTheMonth({ db, actor }: Ctx, input: unknown): StarOfTheMonth[] {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("star");
  for (const key of Object.keys(input)) if (!["month", "id"].includes(key)) throw bad(key);
  if (!isMonth(input.month)) throw bad("month");
  const month = input.month;
  if (input.id !== null && typeof input.id !== "string") throw bad("id");
  const id = input.id;
  tx(db, () => {
    if (id !== null) {
      const ok = db.prepare("select 1 from profiles where id = ? and status = 'approved'").get(id);
      if (!ok) throw new AccessError("Only an approved member can be a Star of the Month.", 409);
    }
    const before = (db.prepare("select user_id from star_of_the_month where month = ?").get(month) as { user_id: string } | undefined)?.user_id ?? null;
    if (before === id) return;
    if (id === null) db.prepare("delete from star_of_the_month where month = ?").run(month);
    else db.prepare(`insert into star_of_the_month (month, user_id, set_by) values (?, ?, ?)
      on conflict (month) do update set user_id = excluded.user_id, set_by = excluded.set_by, set_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`).run(month, id, me.id);
    logAudit(db, { actor: me.id, kind: "member.star_of_the_month", subject: { type: "member", id: id ?? before! }, detail: { month, from: before, to: id } });
  });
  return starsOfTheMonth({ db, actor });
}
