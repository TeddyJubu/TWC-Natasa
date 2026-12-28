// Server-only: the worker that keeps the site and the messages service in step (docs/agents/messages.md, "The site's side").
// Only while MESSAGES_URL and MESSAGES_SECRET are set, once a minute and one run at a time, it
//   1. reads the account ids the service knows and sends back who is inactive (`PUT /internal/inactive`: not an approved
//      member or an admin with the feature), the whole list each time it changes;
//   2. tells each reader of an unread message once, as `message.received` through notify(), then acknowledges it;
// and once an hour compares the service's ids with this database's accounts and has the service erase those that are gone.
// A mistake here must never erase everyone: the comparison is refused when this database has no accounts at all, and
// skipped, with a log line, when more than 20 percent of the service's ids (and more than 5) would go.
// Every failure is one log line with a status or a name, never an id, an address or a word of anyone's.
import type { DB } from "@/server/db";
import { appUrl, messagesOn } from "@/server/config";
import { firstName, notify } from "@/server/notify";
import { hasAdminRole } from "@/server/guard";
import { tierHas } from "@/features/membership/plans";
import { messageMail } from "@/features/notifications/texts";
import { messageTopic } from "./notices";
import { siteCall } from "./service.server";

export const SYNC_EVERY_MS = 60_000;
export const COMPARE_EVERY_MS = 3_600_000;
/** What the comparison will erase in one run: no more than this share of the service's ids, and then only past this many. */
export const MAX_GONE_SHARE = 0.2;
export const MIN_GONE_REFUSED = 5;
/** Pages of ids read in one run (500 each), so a service that never ends its list can't hold the worker. */
const MAX_PAGES = 200;
/** A notice already queued this recently is a retry of one whose acknowledgement was lost: not told twice. */
export const RETRY_WINDOW_MS = 90_000;

type Notice = { id: unknown; to: unknown; from: unknown; conversationId: unknown };

/** Every account id the service knows, or null when its list can't be read whole (a gap would read as "gone"). */
export async function serviceIds(): Promise<string[] | null> {
  const ids: string[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const answer: { ids?: unknown; next?: unknown } | null = await siteCall<{ ids?: unknown; next?: unknown }>("GET", `/internal/users${after === null ? "" : `?after=${encodeURIComponent(after)}`}`);
    if (!answer || !Array.isArray(answer.ids) || !answer.ids.every((id) => typeof id === "string")) return null;
    ids.push(...(answer.ids as string[]));
    if (answer.next === null || answer.next === undefined || answer.next === "") return [...new Set(ids)];
    if (typeof answer.next !== "string" && typeof answer.next !== "number") return null;
    const next: string = String(answer.next);
    if (next === after) return null;
    after = next;
  }
  return null;
}

type Account = { id: string; status: string | null; tier: string | null };

/** Whether an account is in for messages: approved with the feature, or an admin. */
export function isActive(db: DB, a: Account): boolean {
  return hasAdminRole(db, a.id) || (a.status === "approved" && tierHas(a.tier, "directMessages"));
}

/** Every account here, with what decides whether it is in. */
const accounts = (db: DB): Account[] =>
  db.prepare(`select u.id, p.status, p.tier from "user" u left join profiles p on p.id = u.id`).all() as Account[];

/** The service's ids that are not in for messages here: gone accounts included, until the comparison erases them. */
export function inactiveOf(db: DB, known: string[]): string[] {
  const active = new Set(accounts(db).filter((a) => isActive(db, a)).map((a) => a.id));
  return known.filter((id) => !active.has(id)).sort();
}

let lastInactive = "";
/** Sends the inactive list when it changed since the last time it went (the service replaces its own with it). */
async function sendInactive(db: DB, known: string[]): Promise<void> {
  const ids = inactiveOf(db, known);
  const key = JSON.stringify(ids);
  if (key === lastInactive) return;
  await siteCall("PUT", "/internal/inactive", { ids });
  lastInactive = key;
}

const told = (db: DB, topic: string, now: number) =>
  !!db.prepare("select 1 from outbox where topic = ? and created_at > ? union all select 1 from notification_digest where topic = ? and created_at > ? limit 1").get(topic, now - RETRY_WINDOW_MS, topic, now - RETRY_WINDOW_MS);

/** The id of a notice that is well formed, else null. */
const wellFormed = (n: Notice): n is { id: string | number; to: string; from: string; conversationId: string } =>
  (typeof n.id === "string" || typeof n.id === "number") && typeof n.to === "string" && typeof n.from === "string" && typeof n.conversationId === "string"
  && /^[A-Za-z0-9-]{1,64}$/.test(n.conversationId);

/**
 * Tells each reader the service named, once. The words say only who wrote (her first name) and link to the conversation,
 * never what she wrote. A notice for someone who is gone is acknowledged and told to no one; one that can't be stored is
 * left, so the next run tries it again.
 */
export async function tellNotices(db: DB, now = Date.now()): Promise<number> {
  const answer = await siteCall<{ notices?: unknown }>("GET", "/internal/notices");
  if (!answer || !Array.isArray(answer.notices)) return 0;
  const done: (string | number)[] = [];
  for (const raw of answer.notices as Notice[]) {
    if (typeof raw !== "object" || raw === null || !wellFormed(raw)) continue;
    try {
      const reader = db.prepare(`select u.id, lower(u.email) as email, coalesce(nullif(trim(p.full_name), ''), nullif(trim(u.name), ''), '') as name from "user" u left join profiles p on p.id = u.id where u.id = ?`).get(raw.to) as { id: string; email: string; name: string } | undefined;
      const writer = db.prepare(`select coalesce(nullif(trim(p.full_name), ''), nullif(trim(u.name), ''), '') as name from "user" u left join profiles p on p.id = u.id where u.id = ?`).get(raw.from) as { name: string } | undefined;
      const topic = messageTopic(raw.conversationId, raw.from);
      if (reader && writer && !told(db, topic, now)) {
        const first = firstName(writer.name);
        const link = `/messages?c=${raw.conversationId}` as const;
        notify(db, { kind: "message.received", to: reader.email, userId: reader.id, person: first === "there" ? undefined : first, topic, link, ...messageMail(appUrl(), firstName(reader.name), first === "there" ? "A member" : first, link) }, now);
      }
      done.push(raw.id);
    } catch {
      console.warn("[messages] a notice could not be stored; it is tried again next minute");
    }
  }
  if (done.length) await siteCall("POST", "/internal/notices/ack", { ids: done });
  return done.length;
}

/** What the comparison would erase: the service's ids that this database has no account for, or null when it must not go ahead. */
export function goneFor(db: DB, known: string[]): string[] | null {
  const here = new Set(accounts(db).map((a) => a.id));
  if (here.size === 0) {
    console.warn("[messages] comparison refused: this database has no accounts");
    return null;
  }
  const gone = known.filter((id) => !here.has(id));
  if (gone.length > MIN_GONE_REFUSED && gone.length > known.length * MAX_GONE_SHARE) {
    console.warn(`[messages] comparison skipped: ${gone.length} of ${known.length} ids would be erased`);
    return null;
  }
  return gone;
}

/** Has the service erase everyone this database no longer has. Best effort: one that fails is left for the next hour. */
export async function eraseGone(db: DB, known: string[]): Promise<number> {
  const gone = goneFor(db, known);
  let erased = 0;
  for (const id of gone ?? []) {
    try {
      await siteCall("DELETE", `/internal/users/${encodeURIComponent(id)}`);
      erased++;
    } catch {
      // siteCall has logged its one line; the rest wait for the next hour.
      break;
    }
  }
  return erased;
}

/** One run of the worker: ids and the inactive list, the notices, and (`compare`) the comparison. Each part fails on its own. */
export async function syncOnce(db: DB, { compare = false, now = Date.now() }: { compare?: boolean; now?: number } = {}): Promise<void> {
  if (!messagesOn()) return;
  let known: string[] | null = null;
  try {
    known = await serviceIds();
    if (known) await sendInactive(db, known);
  } catch (error) {
    if ((error as { code?: string } | null)?.code !== "UNAVAILABLE") console.warn("[messages] inactive list failed: error");
  }
  try {
    await tellNotices(db, now);
  } catch (error) {
    if ((error as { code?: string } | null)?.code !== "UNAVAILABLE") console.warn("[messages] notices failed: error");
  }
  if (compare && known) {
    try {
      await eraseGone(db, known);
    } catch (error) {
      if ((error as { code?: string } | null)?.code !== "UNAVAILABLE") console.warn("[messages] comparison failed: error");
    }
  }
}

type Worker = { timer: ReturnType<typeof setInterval>; running: Promise<void> | null; compareAt: number };
let worker: Worker | null = null;

/** Starts the one worker (src/server.ts), only while messages are on. One run at a time; the timer never keeps the process alive. */
export function startMessagesSync(db: DB): void {
  if (worker || !messagesOn()) return;
  const tick = async (): Promise<void> => {
    if (w.running) return;
    const compare = Date.now() >= w.compareAt;
    if (compare) w.compareAt = Date.now() + COMPARE_EVERY_MS;
    w.running = syncOnce(db, { compare }).finally(() => { w.running = null; });
    await w.running;
  };
  const w: Worker = { timer: setInterval(() => void tick(), SYNC_EVERY_MS), running: null, compareAt: Date.now() + COMPARE_EVERY_MS };
  worker = w;
  w.timer.unref();
  void tick();
}

/** For tests. */
export async function stopMessagesSync(): Promise<void> {
  const w = worker;
  lastInactive = "";
  if (!w) return;
  clearInterval(w.timer);
  worker = null;
  await w.running;
}
