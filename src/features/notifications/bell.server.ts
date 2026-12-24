// Server-only: the bell (TWCN-19, PR 2; docs/agents/notifications.md). Her newest notifications and how many are
// unread, marking them read, and the daily prune. notify() writes the rows (src/server/notify.ts); a row is a kind and a
// link, and its line comes from the catalogue, so the bell never holds a copy of a message, a name or a title.
import { DEFAULTS, KINDS, bellOf, groupOf, isAdminGroup, type Kind } from "./catalogue";
import type { Ctx } from "@/server/context.server";
import type { DB } from "@/server/db";
import { isAdmin, requireSession, type SignedIn } from "@/server/guard";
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

/**
 * The SQL that keeps her bell to what she may see: an admin's alerts only for an admin (`isAdmin`, as requireAdmin asks);
 * her member notices always. Reading and marking both use it.
 */
function visible(db: DB, me: SignedIn): { sql: string; args: string[] } {
  const hidden = isAdmin(db, me) ? [] : ADMIN_KINDS;
  return { sql: hidden.length ? ` and kind not in (${hidden.map(() => "?").join(", ")})` : "", args: hidden };
}

/** Her bell: the newest notifications (a kind this release doesn't know is left out) and how many are unread. */
export function bellView({ db, actor }: Ctx): BellView {
  const me = requireSession(actor);
  const only = visible(db, me);
  const rows = db.prepare(`select id, kind, link, created_at, read_at from notifications where user_id = ?${only.sql} order by created_at desc, id desc limit ?`)
    .all(me.id, ...only.args, BELL_SHOWN) as { id: number; kind: string; link: string; created_at: number; read_at: number | null }[];
  const items = rows.flatMap((r) => {
    const bell = isKind(r.kind) ? bellOf(r.kind) : null;
    if (!isKind(r.kind) || !bell) return [];
    const group = groupOf(r.kind);
    return [{ id: r.id, group, label: DEFAULTS[group].label, text: bell.text, link: r.link, at: r.created_at, read: r.read_at !== null }];
  });
  const unread = (db.prepare(`select count(*) as n from notifications where user_id = ? and read_at is null${only.sql}`).get(me.id, ...only.args) as { n: number }).n;
  return { unread, items };
}

/** Marks her notifications read: `{ ids: number[] }` (at most 100, hers only) or `{ all: true }`, only ones her bell shows. Returns her bell. */
export function markBellRead(c: Ctx, input: unknown, now = Date.now()): BellView {
  const me = requireSession(c.actor);
  if (!isObject(input)) throw bad("notifications");
  const only = visible(c.db, me);
  if (input.all === true) {
    c.db.prepare(`update notifications set read_at = ? where user_id = ? and read_at is null${only.sql}`).run(now, me.id, ...only.args);
  } else {
    const ids = input.ids;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100 || !ids.every((i) => Number.isSafeInteger(i) && i > 0)) throw bad("notifications");
    const mark = c.db.prepare(`update notifications set read_at = ? where id = ? and user_id = ? and read_at is null${only.sql}`);
    for (const id of ids as number[]) mark.run(now, id, me.id, ...only.args);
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
