// Server-only: the Monday Highlights picker (Tiers spec §2: Members "can be picked", Business "a guaranteed spotlight
// once a year"; Lexicon §6: a full star makes her eligible; task SYE-84, migration 0056). Admins only. It lists the
// listed members whose tier has `mondayHighlights` and whose star is full, Business ones overdue first, with the facts
// she stored to copy; picking records one member per Monday (this week or later) with an audit_log row. Nothing is sent;
// this week's pick marks her card in the members' directory (lexiconDirectory), and where else the highlight goes, and in
// what words, is the owner's, outside this code.
import type { Ctx } from "@/server/context.server";
import { tx, type DB } from "@/server/db";
import { AccessError, requireAdmin } from "@/server/guard";
import { logAudit } from "@/server/audit-log";
import { appUrl } from "@/server/email";
import { bad, isObject } from "@/server/validate";
import { tierHas } from "@/features/membership/plans";
import { memberSlug } from "@/features/members/map";
import { listedLexicons } from "@/features/lexicon/lexicon.server";
import { CONSTELLATIONS } from "@/features/directory/constellations";
import { addWeeks, isMonday, mondayOf } from "@/features/weekly/weekly";
import { OVERDUE_MONTHS, PAST_WEEKS, type AdminHighlights, type HighlightCandidate } from "./highlights";

/** The day `months` months before `day` (YYYY-MM-DD). */
const monthsBefore = (day: string, months: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
};

function candidates(db: DB, today: string): HighlightCandidate[] {
  const last = new Map((db.prepare("select member_id, max(week) as week from monday_highlights group by member_id").all() as { member_id: string; week: string }[])
    .map((r) => [r.member_id, r.week]));
  const yearAgo = monthsBefore(today, OVERDUE_MONTHS);
  const out = listedLexicons(db)
    .filter((m) => m.star.full && tierHas(m.tier, "mondayHighlights"))
    .map((m): HighlightCandidate => {
      const lastPicked = last.get(m.id) ?? null;
      const guaranteed = tierHas(m.tier, "mondayHighlightsGuaranteed");
      // Owed one a year: overdue when her last pick (or, with none, her membership) is 12 months old or more.
      const since = lastPicked ?? m.memberSince?.slice(0, 10) ?? null;
      return {
        id: m.id, name: m.name, catalogueNumber: m.catalogueNumber, tier: m.tier, con: m.con, star: m.star, lastPicked,
        guaranteed, overdue: guaranteed && since !== null && since <= yearAgo,
        facts: {
          name: m.name, role: m.role, business: m.business, neighborhood: m.neighborhood,
          constellation: CONSTELLATIONS.find((c) => c.id === m.con)?.name ?? "", website: m.website, currently: m.currently,
          profileUrl: `${appUrl()}/members/${memberSlug({ name: m.name, catalogueNumber: m.catalogueNumber })}`,
          // A tab she keeps to herself stays hers: its answers never reach the picker.
          answers: m.answers.filter((a) => a.visibility !== "hidden"),
        },
      };
    });
  // Overdue first, then never picked, then the longest since her last pick; ties by name.
  const rank = (c: HighlightCandidate) => (c.overdue ? 0 : c.lastPicked === null ? 1 : 2);
  return out.sort((a, b) => rank(a) - rank(b) || (a.lastPicked ?? "").localeCompare(b.lastPicked ?? "") || a.name.localeCompare(b.name));
}

/** The picker: this Monday, the picks from PAST_WEEKS back and every one ahead, and who may be picked. */
export function adminHighlights({ db, actor }: Ctx, now = new Date()): AdminHighlights {
  requireAdmin(db, actor);
  const current = mondayOf(now);
  const marked = new Set(listedLexicons(db).filter((m) => tierHas(m.tier, "mondayHighlights")).map((m) => m.id)); // as lexiconDirectory marks her card
  const picks = (db.prepare(
    `select h.week, h.member_id, p.full_name, h.picked_by, h.picked_at from monday_highlights h join profiles p on p.id = h.member_id
     where h.week >= ? order by h.week desc`,
  ).all(addWeeks(current, -PAST_WEEKS)) as { week: string; member_id: string; full_name: string; picked_by: string | null; picked_at: string }[])
    .map((r) => ({ week: r.week, memberId: r.member_id, name: r.full_name, pickedBy: r.picked_by, pickedAt: r.picked_at, ...(r.week >= current && !marked.has(r.member_id) && { unlisted: true as const }) }));
  return { current, picks, candidates: candidates(db, now.toISOString().slice(0, 10)) };
}

const weekOf = (v: unknown, now: Date) => {
  const week = typeof v === "string" && isMonday(v) ? v : null;
  if (!week) throw new AccessError("Pick a Monday.", 400);
  if (week < mondayOf(now)) throw new AccessError("That Monday has passed. Pick this week or a later one.", 400);
  return week;
};

/**
 * Records (or changes) the member picked for a Monday, this week or later: an eligible one only. One audit_log row.
 * `was` is who the admin's page showed as picked (null: nobody): a pick another admin has made since stands (409).
 */
export function pickHighlight({ db, actor }: Ctx, input: unknown, now = new Date()): AdminHighlights {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("highlight");
  const week = weekOf(input.week, now);
  if (typeof input.member !== "string") throw bad("member");
  const member = input.member;
  if (input.was !== undefined && input.was !== null && typeof input.was !== "string") throw bad("member");
  tx(db, () => {
    if (!candidates(db, now.toISOString().slice(0, 10)).some((c) => c.id === member)) {
      throw new AccessError("She can’t be picked: a listed Member or Business member with a full star can.", 409, "NOT_ELIGIBLE");
    }
    const before = db.prepare("select member_id from monday_highlights where week = ?").get(week) as { member_id: string } | undefined;
    if (before?.member_id === member) return;
    if (input.was !== undefined && (before?.member_id ?? null) !== input.was) {
      throw new AccessError("Another admin has changed that Monday’s pick since you opened this page, so yours wasn’t made. Look at who is picked now, then pick again.", 409, "PICK_CHANGED");
    }
    db.prepare(
      `insert into monday_highlights (week, member_id, picked_by, picked_at) values (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       on conflict (week) do update set member_id = excluded.member_id, picked_by = excluded.picked_by, picked_at = excluded.picked_at`,
    ).run(week, member, me.id);
    logAudit(db, { actor: me.id, kind: "highlight.picked", subject: { type: "member", id: member }, detail: { week, replaced: before?.member_id ?? null } });
  });
  return adminHighlights({ db, actor }, now);
}

/**
 * Takes a Monday's pick back, this week or later. One audit_log row. `member` is who the admin's page showed as picked:
 * when another admin has picked someone else since, nothing is taken back (409).
 */
export function clearHighlight({ db, actor }: Ctx, input: unknown, now = new Date()): AdminHighlights {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("highlight");
  const week = weekOf(input.week, now);
  if (input.member !== undefined && typeof input.member !== "string") throw bad("member");
  tx(db, () => {
    const picked = db.prepare("select member_id from monday_highlights where week = ?").get(week) as { member_id: string } | undefined;
    if (picked && input.member !== undefined && picked.member_id !== input.member) {
      throw new AccessError("Someone else has been picked for that Monday since you opened this page, so nothing was taken back.", 409, "PICK_CHANGED");
    }
    const row = db.prepare("delete from monday_highlights where week = ? returning member_id").get(week) as { member_id: string } | undefined;
    if (row) logAudit(db, { actor: me.id, kind: "highlight.cleared", subject: { type: "member", id: row.member_id }, detail: { week } });
  });
  return adminHighlights({ db, actor }, now);
}
