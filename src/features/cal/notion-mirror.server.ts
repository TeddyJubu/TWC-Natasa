// Server-only: the club's Notion events calendar ("09 — Events Calendar // Claude") shows the site's events, one way.
// The site is the master and Notion only mirrors it (the owner's Option A): a save or a cancel of an event by an admin
// writes the event's name and time there; nothing that is changed in Notion comes back. Only two things of an event ever
// leave this module, its title and its start and end: no description, place, host, count, RSVP, price, cover or address.
//
// It needs NOTION_API_KEY (the same Notion integration as the member count, shared with the calendar) and
// NOTION_EVENTS_SOURCE (the calendar's data source id), both server-only. With either unset the whole thing is a silent
// no-op: nothing is written, not even a row here. The Notion call is never made inside the save's transaction and never
// makes a save fail: the save stores what Notion should show (`recordEventMirror`, inside its transaction), and a worker
// sends it after the commit, trying again later when Notion is down, slow or refuses (`runEventMirror`).
import { createHash } from "node:crypto";
import { logAudit } from "@/server/audit-log";
import { afterCommit, tx, type DB } from "@/server/db";
import { isoToWall } from "./time";
import { isTimeZone } from "./types";

const API = "https://api.notion.com/v1";
const VERSION = "2025-09-03"; // the member count's: pages live in a data source
const TIMEOUT_MS = 10_000; // an answer and its body together, as an email's send gets
const TICK_MS = 30_000;
const BATCH = 10; // pages sent in one pass: Notion's average is 3 requests a second, and these go one at a time
export const MAX_ATTEMPTS = 5;
/** The pause after the first, second, third and fourth failed try. */
const BACKOFF_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000];
const MAX_RETRY_AFTER_MS = 3_600_000;
/** The zone an event that names no usable one is shown in (the site's). */
const SITE_ZONE = "America/New_York";
const PAGE_ID = /^[0-9a-f-]{32,36}$/i;
const SOURCE_ID = /^[0-9a-f-]{32,36}$/i;

type Env = Record<string, string | undefined>;

/** The key and the calendar's data source, or null while the mirror is off (either one unset or the source malformed). */
export function mirrorConfig(env: Env = process.env): { key: string; source: string } | null {
  const key = env.NOTION_API_KEY?.trim(), source = env.NOTION_EVENTS_SOURCE?.trim();
  if (!key || !source || !SOURCE_ID.test(source)) return null;
  return { key, source };
}

/** `live`: published, link only or members only; `draft`: never shown until published; `cancelled`. */
export type MirrorState = "live" | "draft" | "cancelled";
export type MirroredEvent = { uid: string; title: string; startTime: string; endTime: string; timeZone: string; state: MirrorState };

const PREFIX: Record<MirrorState, string> = { live: "", draft: "Draft — ", cancelled: "Cancelled — " };

/** The name and time Notion should show: the only two things sent. Null when the event has no readable title or start. */
export function wanted(event: MirroredEvent): { name: string; start: string; end: string | null; zone: string } | null {
  const title = event.title.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  const zone = isTimeZone(event.timeZone) ? event.timeZone : SITE_ZONE;
  const start = isoToWall(event.startTime, zone);
  if (!title || !start) return null;
  const end = isoToWall(event.endTime, zone);
  // Wall time in the event's own zone, as the site shows it, with the zone beside it (Notion takes no offset then).
  return { name: `${PREFIX[event.state]}${title}`, start: `${start}:00`, end: end && end > start ? `${end}:00` : null, zone };
}

const hashOf = (w: { name: string; start: string; end: string | null; zone: string }) =>
  createHash("sha256").update(JSON.stringify([w.name, w.start, w.end, w.zone])).digest("hex");

type Row = {
  event_uid: string; page_id: string | null; want_name: string; want_start: string; want_end: string | null; want_zone: string;
  want_hash: string; synced_hash: string | null; status: "pending" | "synced" | "failed"; attempts: number; next_at: number;
};

/**
 * Stores what Notion should show for this event, inside the save's own transaction, and wakes the worker once it commits.
 * A draft or a cancelled event that was never shown has nothing to show or to rename: with no row it stores nothing, and
 * one whose page was never made (its send waits, or failed) stops waiting; a page being made just then is renamed by
 * the next pass, as `settle` finds newer words stored. A change
 * that leaves Notion's page as it already is stores nothing to send; any other save of an event whose last send failed
 * tries again. Off, unreadable or failing, it is a quiet false: it never throws into the save that called it.
 */
export function recordEventMirror(db: DB, event: MirroredEvent, env: Env = process.env): boolean {
  if (!mirrorConfig(env)) return false;
  try {
    const want = wanted(event);
    if (!want) return false;
    const row = db.prepare("select * from notion_event_mirror where event_uid = ?").get(event.uid) as Row | undefined;
    if (!row && event.state !== "live") return false;
    const hash = hashOf(want);
    const at = new Date().toISOString();
    if (!row) {
      db.prepare(`insert into notion_event_mirror (event_uid, want_name, want_start, want_end, want_zone, want_hash) values (?, ?, ?, ?, ?, ?)`)
        .run(event.uid, want.name, want.start, want.end, want.zone, hash);
    } else if (row.page_id ? row.synced_hash === hash : event.state !== "live") {
      // Notion already shows exactly this (a change that came back to it, or one that touched nothing it shows), or it
      // shows nothing and should go on showing nothing.
      db.prepare("update notion_event_mirror set want_name = ?, want_start = ?, want_end = ?, want_zone = ?, want_hash = ?, status = 'synced', attempts = 0, last_error = null, updated_at = ? where event_uid = ?")
        .run(want.name, want.start, want.end, want.zone, hash, at, event.uid);
      return false;
    } else {
      db.prepare("update notion_event_mirror set want_name = ?, want_start = ?, want_end = ?, want_zone = ?, want_hash = ?, status = 'pending', attempts = 0, next_at = 0, last_error = null, updated_at = ? where event_uid = ?")
        .run(want.name, want.start, want.end, want.zone, hash, at, event.uid);
    }
    afterCommit(db, wake);
    return true;
  } catch {
    console.error("[notion-events] could not store an event for the mirror");
    return false;
  }
}

type Outcome = { ok: true; pageId: string } | { ok: false; code: string; retry: boolean; wait: number; limited: boolean };

/** Notion's `Retry-After` (seconds) in milliseconds, at most an hour; 0 when it names none. */
function retryAfter(res: Response): number {
  const seconds = Number(res.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, MAX_RETRY_AFTER_MS) : 0;
}

/** One request: the page made, or edited, with the Name and the Date and nothing else. Never reads an error's body. */
async function send(row: Row, config: { key: string; source: string }, fetcher: typeof fetch): Promise<Outcome> {
  const properties = {
    Name: { title: [{ type: "text", text: { content: row.want_name } }] },
    Date: { date: { start: row.want_start, ...(row.want_end ? { end: row.want_end } : {}), time_zone: row.want_zone } },
  };
  const create = !row.page_id;
  let res: Response;
  try {
    res = await fetcher(create ? `${API}/pages` : `${API}/pages/${row.page_id}`, {
      method: create ? "POST" : "PATCH",
      headers: { Authorization: `Bearer ${config.key}`, "Notion-Version": VERSION, "Content-Type": "application/json" },
      body: JSON.stringify(create ? { parent: { type: "data_source_id", data_source_id: config.source }, properties } : { properties }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const name = (error as Error | null)?.name;
    return { ok: false, code: name === "TimeoutError" || name === "AbortError" ? "timeout" : "network", retry: true, wait: 0, limited: false };
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    // 429 (rate limit), 409 (a conflict Notion asks to retry) and any 5xx pass by themselves; the rest (a bad request, a
    // page that is gone, a key or a share that is wrong) won't until someone changes something.
    const retry = res.status === 429 || res.status === 409 || res.status >= 500;
    return { ok: false, code: `http-${res.status}`, retry, wait: res.status === 429 ? retryAfter(res) : 0, limited: res.status === 429 };
  }
  if (!create) {
    await res.body?.cancel().catch(() => undefined);
    return { ok: true, pageId: row.page_id! };
  }
  const id = await res.json().then((body: { id?: unknown } | null) => body?.id, () => undefined);
  // No id means the page was made and can't be edited: sending it again would only make another.
  return typeof id === "string" && PAGE_ID.test(id) ? { ok: true, pageId: id } : { ok: false, code: "bad-response", retry: false, wait: 0, limited: false };
}

/** Records one send's outcome, unless the event was saved again meanwhile (then its newer row stands, to be sent next). */
function settle(db: DB, row: Row, outcome: Outcome, at: number) {
  tx(db, () => {
    const stamp = new Date(at).toISOString();
    if (outcome.ok) {
      // Notion now has this page, whatever has been saved since: keep its id, and send the newer words in the next pass.
      db.prepare(`update notion_event_mirror set page_id = ?, synced_hash = ?, status = case when want_hash = ? then 'synced' else 'pending' end,
        attempts = 0, next_at = 0, last_error = null, last_at = ?, updated_at = ? where event_uid = ?`).run(outcome.pageId, row.want_hash, row.want_hash, at, stamp, row.event_uid);
      return;
    }
    const now = db.prepare("select attempts, want_hash from notion_event_mirror where event_uid = ?").get(row.event_uid) as { attempts: number; want_hash: string } | undefined;
    if (!now || now.want_hash !== row.want_hash) return;
    const attempts = now.attempts + 1;
    if (!outcome.retry || attempts >= MAX_ATTEMPTS) {
      db.prepare("update notion_event_mirror set status = 'failed', attempts = ?, last_error = ?, last_at = ?, updated_at = ? where event_uid = ?").run(attempts, outcome.code, at, stamp, row.event_uid);
      logAudit(db, { actor: null, kind: "notion.event_mirror_failed", subject: { type: "event", id: row.event_uid }, detail: { attempts, code: outcome.code } });
      return;
    }
    const pause = Math.max(BACKOFF_MS[Math.min(attempts, BACKOFF_MS.length) - 1]!, outcome.wait);
    db.prepare("update notion_event_mirror set attempts = ?, next_at = ?, last_error = ?, last_at = ?, updated_at = ? where event_uid = ?").run(attempts, at + pause, outcome.code, at, stamp, row.event_uid);
  });
}

export type RunOptions = { fetcher?: typeof fetch; env?: Env; now?: () => number };

/**
 * One pass of the worker: what is due goes to Notion, one page at a time, the newest words of each event. Stops at once
 * when Notion says to slow down (its 429 is recorded with its Retry-After). Returns how many it tried. Off, it does nothing.
 */
export async function runEventMirror(db: DB, { fetcher = fetch, env = process.env, now = Date.now }: RunOptions = {}): Promise<number> {
  const config = mirrorConfig(env);
  if (!config) return 0;
  const due = db.prepare("select event_uid from notion_event_mirror where status = 'pending' and next_at <= ? order by next_at, event_uid limit ?").all(now(), BATCH) as { event_uid: string }[];
  let tried = 0;
  for (const { event_uid } of due) {
    // Read again: an earlier send's wait may have let a save change this one.
    const row = db.prepare("select * from notion_event_mirror where event_uid = ? and status = 'pending'").get(event_uid) as Row | undefined;
    if (!row) continue;
    if (row.page_id && row.synced_hash === row.want_hash) {
      db.prepare("update notion_event_mirror set status = 'synced', attempts = 0, last_error = null where event_uid = ?").run(event_uid);
      continue;
    }
    const outcome = await send(row, config, fetcher);
    tried++;
    if (!outcome.ok) console.error(`[notion-events] send failed: ${outcome.code}`);
    settle(db, row, outcome, now());
    if (!outcome.ok && outcome.limited) break;
  }
  return tried;
}

/**
 * Puts the events whose send gave up back in line, so their next pass tries again: all of them, or only those that
 * failed with one of `codes` (a restart after a fixed key or a newly shared page). Returns how many.
 */
export function requeueFailedMirrors(db: DB, codes?: readonly string[]): number {
  if (codes && !codes.length) return 0;
  const where = codes ? ` and last_error in (${codes.map(() => "?").join(", ")})` : "";
  return Number(db.prepare(`update notion_event_mirror set status = 'pending', attempts = 0, next_at = 0 where status = 'failed'${where}`).run(...(codes ?? [])).changes);
}

let worker: { db: DB; options: RunOptions; timer: ReturnType<typeof setInterval>; running: Promise<void> | null; again: boolean } | null = null;

function tick() {
  const w = worker;
  if (!w) return;
  if (w.running) {
    w.again = true;
    return;
  }
  w.running = runEventMirror(w.db, w.options)
    .then(() => undefined)
    .catch((error: unknown) => console.error("[notion-events] run failed:", (error as Error | null)?.name ?? "unknown"))
    .finally(() => {
      w.running = null;
      if (w.again) {
        w.again = false;
        tick();
      }
    });
}

/** Wakes the worker after the save's transaction: a new page goes out at once instead of at the next tick. */
function wake() {
  if (worker) setTimeout(tick, 0);
}

/** Starts the one worker of this process (src/server.ts); it never keeps the process alive. A second call does nothing. */
export function startEventMirror(db: DB, options: RunOptions = {}): void {
  if (worker) return;
  // A restart is how a fixed key or a newly shared calendar takes effect: what was refused for either tries again.
  requeueFailedMirrors(db, ["http-401", "http-403"]);
  worker = { db, options, timer: setInterval(tick, TICK_MS), running: null, again: false };
  worker.timer.unref();
  tick();
}

/** Stops the worker and waits for a pass in progress: for tests. */
export async function stopEventMirror(): Promise<void> {
  const w = worker;
  if (!w) return;
  clearInterval(w.timer);
  worker = null;
  await w.running;
}
