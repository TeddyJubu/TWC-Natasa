// Server-only: the bell (TWCN-19, PR 2; docs/agents/notifications.md). Her newest notifications and how many are
// unread, marking them read, and the daily prune. notify() writes the rows (src/server/notify.ts); a row is a kind and a
// link, and its line comes from the catalogue, so the bell never holds a copy of a message, a name or a title.
import { KINDS, bellOf, groupOf, isAdminGroup, type Kind } from "./catalogue";
import type { Ctx } from "@/server/context.server";
import type { DB } from "@/server/db";
import { isAdmin, requireSession } from "@/server/guard";
import { bad, isObject } from "@/server/validate";
import type { BellView } from "./types";

/** How many the bell lists, newest first. */
export const BELL_SHOWN = 30;
/** Rows go this many days after they were written, read or not. */
export const BELL_KEEP_DAYS = 90;
const DAY_MS = 86_400_000;

const isKind = (k: string): k is Kind => Object.hasOwn(KINDS, k);
/** The kinds an admin group's alerts are written under. */
const ADMIN_KINDS = (Object.keys(KINDS) as Kind[]).filter((k) => isAdminGroup(groupOf(k)));

/** Her bell: the newest notifications (a kind this release doesn't know is left out) and how many are unread. */
export function bellView({ db, actor }: Ctx): BellView {
  const me = requireSession(actor);
  // An admin's alerts only while she may use the admin tools (her second factor proven, as requireAdmin asks); her
  // member notices always.
  const hidden = isAdmin(db, me) ? [] : ADMIN_KINDS;
  const only = hidden.length ? ` and kind not in (${hidden.map(() => "?").join(", ")})` : "";
  const rows = db.prepare(`select id, kind, link, created_at, read_at from notifications where user_id = ?${only} order by created_at desc, id desc limit ?`)
    .all(me.id, ...hidden, BELL_SHOWN) as { id: number; kind: string; link: string; created_at: number; read_at: number | null }[];
  const items = rows.flatMap((r) => {
    const bell = isKind(r.kind) ? bellOf(r.kind) : null;
    return bell ? [{ id: r.id, text: bell.text, link: r.link, at: r.created_at, read: r.read_at !== null }] : [];
  });
  const unread = (db.prepare(`select count(*) as n from notifications where user_id = ? and read_at is null${only}`).get(me.id, ...hidden) as { n: number }).n;
  return { unread, items };
}

/** Marks her notifications read: `{ ids: number[] }` (at most 100, hers only) or `{ all: true }`. Returns her bell. */
export function markBellRead(c: Ctx, input: unknown, now = Date.now()): BellView {
  const me = requireSession(c.actor);
  if (!isObject(input)) throw bad("notifications");
  if (input.all === true) {
    c.db.prepare("update notifications set read_at = ? where user_id = ? and read_at is null").run(now, me.id);
  } else {
    const ids = input.ids;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100 || !ids.every((i) => Number.isSafeInteger(i) && i > 0)) throw bad("notifications");
    const mark = c.db.prepare("update notifications set read_at = ? where id = ? and user_id = ? and read_at is null");
    for (const id of ids as number[]) mark.run(now, id, me.id);
  }
  return bellView(c);
}

/** Deletes every bell row older than BELL_KEEP_DAYS; how many went. */
export function pruneBell(db: DB, now = Date.now()): number {
  return Number(db.prepare("delete from notifications where created_at < ?").run(now - BELL_KEEP_DAYS * DAY_MS).changes);
}

let pruneTimer: ReturnType<typeof setInterval> | null = null;

/** Prunes at start and daily in this process (src/server.ts); never keeps it alive. Twice does nothing. */
export function startBellPrune(db: DB): void {
  if (pruneTimer) return;
  const run = () => {
    try {
      pruneBell(db);
    } catch (error) {
      console.error("[bell] prune failed:", (error as Error | null)?.name ?? "error");
    }
  };
  pruneTimer = setInterval(run, DAY_MS);
  pruneTimer.unref();
  run();
}

/** For tests. */
export function stopBellPrune(): void {
  if (pruneTimer) clearInterval(pruneTimer);
  pruneTimer = null;
}
