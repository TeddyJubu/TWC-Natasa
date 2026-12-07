// Server-only: /admin's Activity (SYE-68), every recorded action in one list, newest first: admin_actions (approvals,
// declines, notes, neighborhoods) and audit_log (every logAudit kind). Names are resolved now, so a renamed member
// reads by her current name and a deleted account as "a removed account"; the sentences are built here so the search
// matches what the admin reads, and the list is paged.
import type { Ctx } from "@/server/context.server";
import { requireAdmin } from "@/server/guard";
import { isObject, str } from "@/server/validate";
import { describeAudit, type ActivityEntry } from "./activity";
import { describeAction, matchesSearch, type ActionKind } from "./format";

export const ACTIVITY_PAGE = 50;
/** What the app's own jobs (the outbox, the sweeps, the billing worker) are called as the actor. */
export const SYSTEM_ACTOR = "The site";
export type ActivityPage = { entries: ActivityEntry[]; total: number };

type Action = { id: number; action: ActionKind; application_id: string | null; actor_id: string | null; detail: string; created_at: string; subject_name: string | null };
type Audit = { id: number; at: string; actor_id: string | null; kind: string; subject_type: string | null; subject_id: string | null; detail: string };

/** Activity, newest first: `limit` entries (a multiple of ACTIVITY_PAGE, at most 20 pages) of those matching `query`. */
export function adminActivity({ db, actor }: Ctx, input: unknown = {}): ActivityPage {
  requireAdmin(db, actor);
  const query = isObject(input) && input.query !== undefined ? str(input.query, "search", 200) : "";
  const pages = isObject(input) && typeof input.pages === "number" && Number.isInteger(input.pages) ? Math.min(Math.max(input.pages, 1), 20) : 1;

  const people = new Map<string, string>();
  for (const p of db.prepare(`select u.id, coalesce(nullif(trim(p.full_name), ''), nullif(trim(u.name), ''), 'Unnamed member') as name
    from "user" u left join profiles p on p.id = u.id`).all() as { id: string; name: string }[]) people.set(p.id, p.name);
  const names = (id: unknown) => (typeof id === "string" ? people.get(id) ?? null : null);
  const actorName = (id: string | null, removed: string) => (id === null ? SYSTEM_ACTOR : names(id) ?? removed);

  const actions = db.prepare(
    `select a.id, a.action, a.application_id, a.actor_id, a.detail, a.created_at,
       case when a.application_id is not null then app.full_name
            when mu.id is not null then coalesce(nullif(trim(mp.full_name), ''), nullif(trim(mu.name), ''), 'Unnamed member') end as subject_name
     from admin_actions a
     left join applications app on app.id = a.application_id
     left join "user" mu on mu.id = a.member_id left join profiles mp on mp.id = a.member_id`,
  ).all() as Action[];
  const audits = db.prepare("select id, at, actor_id, kind, subject_type, subject_id, detail from audit_log").all() as Audit[];

  const all: ActivityEntry[] = [
    ...actions.map((a) => ({ key: `a${a.id}`, at: a.created_at, actor: actorName(a.actor_id, "A removed admin"), text: describeAction(a) })),
    ...audits.map((r) => {
      let detail: Record<string, unknown> = {};
      try { detail = JSON.parse(r.detail) as Record<string, unknown>; } catch { /* the column is valid JSON by its CHECK */ }
      return { key: `l${r.id}`, at: r.at, actor: actorName(r.actor_id, "A removed admin"), text: describeAudit({ ...r, detail }, names) };
    }),
  ].sort((x, y) => y.at.localeCompare(x.at) || y.key.localeCompare(x.key));
  const matching = query ? all.filter((e) => matchesSearch(query, [e.actor, e.text])) : all;
  return { entries: matching.slice(0, pages * ACTIVITY_PAGE), total: matching.length };
}
