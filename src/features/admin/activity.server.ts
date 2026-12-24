// Server-only: /admin's Activity (SYE-68), every recorded action in one list, newest first: admin_actions (approvals,
// declines, notes, neighborhoods) and audit_log (every logAudit kind). Names are resolved now, so a renamed member
// reads by her current name and a deleted account as "a removed account"; the sentences are built here so the search
// matches what the admin reads. Rows are read newest first and the read stops once the page is full.
import type { Ctx } from "@/server/context.server";
import { requireAdmin } from "@/server/guard";
import { isObject, str } from "@/server/validate";
import { ACTIVITY_MAX_PAGES, ACTIVITY_PAGE, describeAudit, REMOVED_ACTOR, type ActivityEntry } from "./activity";
import { describeAction, matchesSearch, type ActionKind } from "./format";

export { ACTIVITY_MAX_PAGES, ACTIVITY_PAGE };
/** What the app's own jobs (the outbox, the sweeps, the billing worker) are called as the actor. */
export const SYSTEM_ACTOR = "The site";
/** `more`: older rows that match exist past these (past the last page too, which the list then says). */
export type ActivityPage = { entries: ActivityEntry[]; more: boolean };

type Row = {
  src: "a" | "l"; id: number; at: string; actor_id: string | null; kind: string; subject_type: string | null; subject_id: string | null;
  detail: string; application_id: string | null; subject_name: string | null; op: string | null;
};

const MEMBER_NAME = "coalesce(nullif(trim(mp.full_name), ''), nullif(trim(mu.name), ''), 'Unnamed member')";
/**
 * Both tables as one stream, newest first; an action on an application names her account's current name when it has one.
 * An outbox row counts only if it was made before the audit row, since SQLite can give a deleted row's id to a newer one.
 */
const STREAM = `
  select 'a' as src, a.id, a.created_at as at, a.actor_id, a.action as kind, null as subject_type, null as subject_id, a.detail,
    a.application_id,
    case when mu.id is not null then ${MEMBER_NAME} when a.application_id is not null then app.full_name end as subject_name,
    null as op
  from admin_actions a
  left join applications app on app.id = a.application_id
  left join "user" mu on mu.id = coalesce(a.member_id, app.user_id) left join profiles mp on mp.id = mu.id
  union all
  select 'l', l.id, l.at, l.actor_id, l.kind, l.subject_type, l.subject_id, l.detail, null, null,
    case when l.subject_type = 'outbox' then (select o.kind from outbox o where o.id = cast(l.subject_id as integer)
      and o.created_at <= cast(round((julianday(l.at) - 2440587.5) * 86400000) as integer)) end
  from audit_log l
  order by at desc, src desc, id desc`;

/** Activity, newest first: the first `pages` pages (ACTIVITY_PAGE rows each, 1 to ACTIVITY_MAX_PAGES) of those matching `query`. */
export function adminActivity({ db, actor }: Ctx, input: unknown = {}): ActivityPage {
  requireAdmin(db, actor);
  const query = isObject(input) && input.query !== undefined ? str(input.query, "search", 200) : "";
  const pages = isObject(input) && typeof input.pages === "number" && Number.isInteger(input.pages) ? Math.min(Math.max(input.pages, 1), ACTIVITY_MAX_PAGES) : 1;
  const want = pages * ACTIVITY_PAGE;

  const people = new Map<string, string>();
  for (const p of db.prepare(`select u.id, ${MEMBER_NAME.replace(/mp\./g, "p.").replace(/mu\./g, "u.")} as name
    from "user" u left join profiles p on p.id = u.id`).all() as { id: string; name: string }[]) people.set(p.id, p.name);
  // Imported records by their own ids (an uploaded photo's subject); an account's id, a UUID, is never one.
  for (const l of db.prepare("select legacy_id as id, full_name as name from legacy_members where trim(full_name) <> ''").all() as { id: string; name: string }[]) {
    if (!people.has(l.id)) people.set(l.id, l.name);
  }
  const names = (id: unknown) => (typeof id === "string" ? people.get(id) ?? null : null);
  const actorName = (id: string | null) => (id === null ? SYSTEM_ACTOR : names(id) ?? REMOVED_ACTOR);

  const entry = (r: Row): ActivityEntry => {
    const actor = actorName(r.actor_id);
    if (r.src === "a") return { key: `a${r.id}`, at: r.at, actor, text: describeAction({ action: r.kind as ActionKind, detail: r.detail, application_id: r.application_id, subject_name: r.subject_name }) };
    let detail: Record<string, unknown> = {};
    try { detail = JSON.parse(r.detail) as Record<string, unknown>; } catch { /* the column is valid JSON by its CHECK */ }
    return { key: `l${r.id}`, at: r.at, actor, text: describeAudit({ ...r, detail }, names) };
  };

  const entries: ActivityEntry[] = [];
  if (!query) {
    const rows = db.prepare(`${STREAM} limit ?`).all(want + 1) as Row[];
    return { entries: rows.slice(0, want).map(entry), more: rows.length > want };
  }
  for (const r of db.prepare(STREAM).iterate() as Iterable<Row>) {
    const e = entry(r);
    if (!matchesSearch(query, [e.actor, e.text])) continue;
    if (entries.length === want) return { entries, more: true };
    entries.push(e);
  }
  return { entries, more: false };
}
