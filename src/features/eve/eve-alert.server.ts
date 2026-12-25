// Server-only: tells the admins once when Eve can't answer. Only the proxy sees Eve's stream pass (eve.server.ts), so
// the failure is read there, never from the browser, and the one email goes through notifyAdmins (admin.eve_down, System).
import { tx, type DB } from "@/server/db";
import { notifyAdmins } from "@/server/notify";

/** At most one alert in this long, however many messages fail: a dead key fails every one. */
export const ALERT_EVERY_MS = 6 * 3_600_000;
/** Its outbox topic: the six hours are read from the outbox, so a restart doesn't begin them again. */
export const ALERT_TOPIC = "eve-down";
/** A failure read in a replay of an old conversation is not news: a line stamped longer ago than this is passed by. */
const FRESH_MS = 30 * 60_000;
/** One line of the stream may be long (a tool's whole answer); a longer one than this is passed unread. */
const MAX_LINE = 1_000_000;

/** The alert's words: what to check, and nothing of the failure (no message, member, key or provider error). */
export const EVE_DOWN_MAIL = {
  subject: "Eve isn’t answering",
  text: [
    "Eve, the admin assistant, isn’t answering right now: her chat can’t look anything up until this is fixed.",
    "",
    "What to check first: the model key on the server that runs Eve, and the credit left on that account. If both are fine, the model’s provider may be having trouble, and Eve starts answering again when it ends.",
    "",
    "We send this at most once every 6 hours, however many messages fail.",
  ].join("\n"),
};

/**
 * Emails the admins that Eve isn't answering, unless they were told within ALERT_EVERY_MS. The words say what to check and
 * hold nothing of the failure itself: no message, no member, no key, no error from the provider. True when it was queued.
 */
export function alertEveDown(db: DB, now = Date.now()): boolean {
  try {
    return tx(db, () => {
      if (db.prepare("select 1 from outbox where topic = ? and created_at > ?").get(ALERT_TOPIC, now - ALERT_EVERY_MS)) return false;
      return notifyAdmins(db, { kind: "admin.eve_down", ...EVE_DOWN_MAIL, topic: ALERT_TOPIC }, now);
    });
  } catch (error) {
    // An alert that can't be stored must never break the stream it was read from.
    console.warn(`[eve] alert not stored: ${(error as Error | null)?.name ?? "error"}`);
    return false;
  }
}

/** Whether one line of Eve's stream says a turn, or the whole conversation, ended in a failure (a model or provider error). */
export function failureIn(line: string, now = Date.now()): boolean {
  // Cheap first: nearly every line is a delta or a lookup, and a refusal (a limit, Stop, the usage limit) isn't "failed".
  if (!line.includes('"failed"') || line.length > MAX_LINE) return false;
  try {
    const record = JSON.parse(line) as { at?: unknown; facts?: { type?: unknown; data?: { outcome?: unknown } }[] };
    const at = typeof record.at === "string" ? Date.parse(record.at) : NaN;
    if (Number.isFinite(at) && now - at > FRESH_MS) return false;
    // `turn.settled` and `session.ended` only: a lookup that failed (`call.settled`) is Eve's to explain, not an outage.
    return (record.facts ?? []).some((fact) => (fact.type === "turn.settled" || fact.type === "session.ended") && fact.data?.outcome === "failed");
  } catch {
    return false;
  }
}

/**
 * Eve's stream, passed on exactly as it comes and as soon as it comes, and read on the side for a failed turn: `onFailure`
 * runs for each, after the bytes that carried it have gone on. Reading never delays or breaks the stream.
 */
export function watchForFailure(body: ReadableStream<Uint8Array>, onFailure: () => void): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  let rest = "";
  const read = (text: string) => {
    const cut = text.lastIndexOf("\n");
    const partial = text.slice(cut + 1);
    rest = partial.length > MAX_LINE ? "" : partial;
    if (cut > 0) for (const line of text.slice(0, cut).split("\n")) if (failureIn(line)) onFailure();
  };
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      try { read(rest + decoder.decode(chunk, { stream: true })); } catch { /* the stream goes on whatever this read made of it */ }
    },
    flush() {
      try { read(`${rest + decoder.decode()}\n`); } catch { /* as above */ }
    },
  }));
}
