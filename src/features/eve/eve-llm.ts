// OpenUI's chat client speaking Eve's session protocol, through the app's admin-only proxy at /api/eve.
// The conversation stays in this tab's memory: nothing is written to browser storage or a third-party service. A reload
// brings it back from the server (eve-restore.ts), which keeps Eve's stream, never from here.
// OpenUI ships an adapter for an older Eve stream, so this one reads the current format (stream version 27).
import { pageNow } from "./page-now";
import { EventType, type AGUIEvent, type ChatLLM, type Message } from "@openuidev/react-headless";

const PREFIX = "/api/eve/v1";
const SESSION_HEADER = "x-eve-session-id";
/** How long the next message waits on a stop's cancel: one that hangs must not freeze the chat. */
const CANCEL_TIMEOUT = 5_000;
export const NEW_CONVERSATION = "(A new conversation: Eve doesn’t see the messages above.)";
/**
 * A decision's note for Eve ("I confirmed …") is sent as a user message named `note:<proposal id>`: the proxy sends the
 * server's own words for that proposal in its place and doesn't count it toward her day's messages (takeNote).
 */
export const NOTE_PREFIX = "note:";
/** The opaque ids of pictures attached to a message, carried on its name (never in its words, so the model gets only ids). */
export const UPLOAD_PREFIX = "uploads:";
const noteOf = (message: Message | undefined): string | undefined =>
  message?.role === "user" && message.name?.startsWith(NOTE_PREFIX) ? message.name.slice(NOTE_PREFIX.length) : undefined;
const uploadsOf = (message: Message | undefined): string[] =>
  message?.role === "user" && message.name?.startsWith(UPLOAD_PREFIX)
    ? message.name.slice(UPLOAD_PREFIX.length).split(",").map((id) => id.trim()).filter(Boolean)
    : [];
export const LIMIT_REACHED = "This conversation has reached its limit. Your next message starts a new one.";

type Cursor = { sessionId?: string; line: number };
type Fact = { type?: string; scope?: { turnId?: unknown }; data?: Record<string, unknown> };
/**
 * What the chat shows of an answer that is still being written: the step Eve is on, in the words her tool gave it, and the
 * text arriving. The draft is not the answer: it can't tell, until its part is complete, whether it is the reply or
 * narration ("I'll look that up"), so it lives here and the answer, as a message, is only ever a completed reply.
 */
export type Live = { label: string | null; draft: string };
export type LiveStore = { get: () => Live; subscribe: (changed: () => void) => () => void };
export type EveLLM = ChatLLM & {
  live: LiveStore;
  /** Carry on in a conversation the server kept: the next message goes to that session, read on from `line`. */
  resume: (sessionId: string, line: number) => void;
  /** Ends the conversation at Eve and forgets it here; the next message starts a new one. */
  end: () => Promise<void>;
};
/** One sent message and the turn that took it in, once the stream says which (`delivery.consumed`). */
type Run = { threadId: string; cursor: Cursor; signal: AbortSignal; deliveryId?: string; turnId?: string; over: boolean; fresh?: boolean };
type StreamLine = { facts?: Fact[]; progress?: Fact; $eve?: string };

const textOf = (message: Pick<Message, "content">): string => {
  const content = message.content as unknown;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (part && typeof part === "object" && "text" in part ? String(part.text ?? "") : "")).join("\n");
};

async function failure(response: Response, fallback: string): Promise<Error> {
  const body = await response.json().catch(() => null) as { error?: unknown } | null;
  return new Error(typeof body?.error === "string" ? body.error : fallback);
}

async function* lines(response: Response): AsyncGenerator<StreamLine> {
  if (!response.body) return;
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += value ?? "";
      const parts = buffer.split("\n");
      buffer = done ? "" : parts.pop() ?? "";
      for (const part of parts) {
        if (!part.trim()) continue;
        try { yield JSON.parse(part) as StreamLine; } catch { /* a line that isn't JSON carries nothing to show */ }
      }
      if (done) return;
    }
  } finally {
    reader.releaseLock();
  }
}

const turnOf = (fact: Fact): unknown => fact.scope?.turnId ?? fact.data?.turnId;

/**
 * "Stop" aborts the browser's read; this also tells Eve, naming the turn it saw so a late stop can't end a newer turn
 * (audit A-36). Before the turn is known, the cancel names none and stops what is running, which is the message just
 * sent: Eve takes a session's deliveries in the order it accepted them, so the cancel comes after it. Best effort: a
 * cancel that fails leaves the turn to finish on its own, as before. Returns the cancel's post, which the next message
 * waits for, so that message is accepted after the cancel and starts a turn of its own instead of joining the stopped one.
 */
function cancel(run: Run): Promise<void> | null {
  if (run.over || !run.cursor.sessionId) return null;
  run.over = true;
  const posted = fetch(`${PREFIX}/session/${encodeURIComponent(run.cursor.sessionId)}/cancel`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(run.turnId ? { turnId: run.turnId } : {}),
  }).then(() => undefined, () => undefined);
  return Promise.race([posted, new Promise<void>((resolve) => setTimeout(resolve, CANCEL_TIMEOUT))]);
}

const errorOf = (fact: Fact): string | null => {
  const error = fact.data?.error as { message?: unknown } | undefined;
  return error ? (typeof error.message === "string" ? error.message : "Eve hit a problem.") : null;
};

const NO_LIVE: Live = { label: null, draft: "" };
function liveStore() {
  let now = NO_LIVE;
  const watchers = new Set<() => void>();
  return {
    get: () => now,
    subscribe: (changed: () => void) => { watchers.add(changed); return () => { watchers.delete(changed); }; },
    set(next: Live) {
      if (next.label === now.label && next.draft === now.draft) return;
      now = next.label === null && next.draft === "" ? NO_LIVE : next;
      for (const changed of watchers) changed();
    },
  };
}

export function createEveLLM(): EveLLM {
  const cursors = new Map<string, Cursor>();
  const live = liveStore();
  let resumed: Cursor | null = null;
  let active: Run | null = null;
  let stopping: Promise<void> | null = null;
  const stop = (run: Run) => {
    const posted = cancel(run);
    if (posted) stopping = posted;
  };

  return {
    live,
    resume(sessionId, line) { resumed = { sessionId, line }; },
    async end() {
      const ending = new Set([...cursors.values(), ...(resumed ? [resumed] : [])].flatMap((c) => (c.sessionId ? [c.sessionId] : [])));
      cursors.clear();
      resumed = null;
      live.set(NO_LIVE);
      await Promise.all([...ending].map((id) => fetch(`${PREFIX}/session/${encodeURIComponent(id)}/end`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then(() => undefined, () => undefined)));
    },
    async send({ messages, threadId, signal }) {
      if (stopping) await stopping;
      stopping = null;
      // Stopped while it waited: nothing was sent, so there is nothing to cancel.
      if (signal.aborted) throw new DOMException("Stopped.", "AbortError");
      let cursor = cursors.get(threadId) ?? resumed ?? { line: 0 };
      const latest = [...messages].reverse().find((m) => m.role === "user");
      const uploads = uploadsOf(latest);
      const post = (to: Cursor) => fetch(to.sessionId ? `${PREFIX}/session/${encodeURIComponent(to.sessionId)}` : `${PREFIX}/session`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // Her own message carries the page she is on, for the proxy to check and put in its own words (page-context.ts).
        body: JSON.stringify({
          message: latest ? textOf(latest).trim() : "",
          ...(noteOf(latest) ? { note: noteOf(latest) } : { page: pageNow() }),
          ...(uploads.length ? { uploads } : {}),
        }),
        // Not aborted by Stop: once Eve has the message, its session and delivery are what the cancel needs.
      });
      let delivered = await post(cursor);
      // A conversation that can't go on (audit A-37) — 30 days old (410), ended by Eve after a day idle (409), or
      // forgotten here (404) — gives way to a new one, unless Stop was pressed meanwhile: nothing was taken.
      const fresh = !!cursor.sessionId && [404, 409, 410].includes(delivered.status);
      if (fresh) {
        cursor = { line: 0 };
        cursors.delete(threadId);
        resumed = null;
        if (signal.aborted) throw new DOMException("Stopped.", "AbortError");
        delivered = await post(cursor);
      }
      if (!delivered.ok) throw await failure(delivered, "Eve couldn’t take that message.");
      const meta = await delivered.json().catch(() => ({})) as { sessionId?: string; deliveryId?: string };
      const sessionId = meta.sessionId ?? delivered.headers.get(SESSION_HEADER)?.trim() ?? cursor.sessionId;
      if (!sessionId) throw new Error("Eve didn’t start a conversation.");
      const line = cursor.sessionId === sessionId ? cursor.line : 0;
      active = { threadId, cursor: { sessionId, line }, signal, ...(typeof meta.deliveryId === "string" ? { deliveryId: meta.deliveryId } : {}), over: false, ...(fresh ? { fresh } : {}) };
      const run = active;
      if (signal.aborted) {
        // The conversation is still this session: the next message goes on in it, from where its stream stands.
        cursors.set(threadId, run.cursor);
        stop(run);
        throw new DOMException("Stopped.", "AbortError");
      }
      signal.addEventListener("abort", () => stop(run), { once: true });
      const stream = await fetch(`${PREFIX}/session/${encodeURIComponent(sessionId)}/stream?startIndex=${line}`, { signal });
      if (!stream.ok || !stream.body) throw await failure(stream, "Eve’s answer was interrupted.");
      return stream;
    },
    streamProtocol: {
      async *parse(response): AsyncGenerator<AGUIEvent> {
        const run = active;
        if (!run) return;
        const messageId = crypto.randomUUID();
        let started = false;
        // The step she is on, and the text arriving: a draft is kept only for a part whose first piece was seen here (after a
        // reconnect the earlier pieces may be gone), and only until its part is complete, when its `phase` says what it was.
        const steps = new Map<string, string>();
        const drafts = new Map<string, string>();
        const finished = new Set<string>();
        const show = () => live.set({ label: [...steps.values()].at(-1) ?? null, draft: [...drafts.values()].at(-1) ?? "" });
        if (run.fresh) {
          const noticeId = crypto.randomUUID();
          yield { type: EventType.TEXT_MESSAGE_START, messageId: noticeId, role: "assistant" } as AGUIEvent;
          yield { type: EventType.TEXT_MESSAGE_CONTENT, messageId: noticeId, delta: NEW_CONVERSATION } as AGUIEvent;
          yield { type: EventType.TEXT_MESSAGE_END, messageId: noticeId } as AGUIEvent;
        }
        let current: Response | null = response;
        const save = () => cursors.set(run.threadId, run.cursor);

        try {
          while (current) {
            const reading: Response = current;
            current = null;
            for await (const record of lines(reading)) {
              if (record.$eve === "stream.ended") {
                run.over = true;
                run.cursor = { line: 0 };
                return;
              }
              if (record.$eve === "stream.lease-ended") {
                const next = await fetch(`${PREFIX}/session/${encodeURIComponent(run.cursor.sessionId ?? "")}/stream?startIndex=${run.cursor.line}`, { signal: run.signal });
                if (!next.ok || !next.body) throw await failure(next, "Eve’s answer was interrupted.");
                current = next;
                break;
              }
              if (record.$eve) continue;
              run.cursor = { ...run.cursor, line: run.cursor.line + 1 };
              // A progress record (it takes a line of its own): text on its way. Only this message's turn, as with the facts.
              const progress = record.progress;
              // Only a part's first piece names its kind and its turn; the rest carry the part's id alone, so they are this turn's
              // when their first piece was.
              if (progress?.type === "content.delta") {
                const { partId, kind, delta } = progress.data ?? {};
                if (typeof partId === "string" && typeof delta === "string" && !finished.has(partId)) {
                  if (kind === undefined) { if (drafts.has(partId)) drafts.set(partId, drafts.get(partId) + delta); }
                  else if (kind === "text" && (!run.deliveryId || (run.turnId && turnOf(progress) === run.turnId))) drafts.set(partId, delta);
                  show();
                }
              }
              let ended = false;
              for (const fact of record.facts ?? []) {
                // Only this message's turn is shown: the rest of a turn that was stopped, or any other, is read past
                // (the cursor moves on) and never answers this message. Without a delivery id, every turn shows, as before.
                if (fact.type === "delivery.consumed" && run.deliveryId && fact.data?.deliveryId === run.deliveryId && typeof fact.data.turnId === "string") {
                  run.turnId = fact.data.turnId;
                  continue;
                }
                if (fact.type === "delivery.settled" && run.deliveryId && fact.data?.deliveryId === run.deliveryId && fact.data.outcome !== "handled" && fact.data.outcome !== "awaiting-input") {
                  ended = true;
                  run.over = true; // over before anything is yielded, so a stop pressed meanwhile cancels nothing
                  if (fact.data.outcome !== "ignored") yield { type: EventType.RUN_ERROR, message: "Eve couldn’t take that message." } as AGUIEvent;
                  continue;
                }
                if (fact.type !== "session.ended" && run.deliveryId && (!run.turnId || turnOf(fact) !== run.turnId)) continue;
                if (fact.type === "call.requested") {
                  // The step's own label, from her tool (`label` in eve/agent/tools), unless the call is hidden or only a control.
                  const { callId, capability } = (fact.data ?? {}) as { callId?: unknown; capability?: { kind?: unknown; label?: unknown; hidden?: unknown } };
                  if (typeof callId === "string" && typeof capability?.label === "string" && capability.label.trim() && capability.kind !== "control" && capability.hidden !== true) {
                    steps.set(callId, capability.label.trim());
                    show();
                  }
                } else if (fact.type === "call.settled") {
                  if (typeof fact.data?.callId === "string" && steps.delete(fact.data.callId)) show();
                } else if (fact.type === "content.completed" && fact.data?.kind === "text" && typeof fact.data.value === "string") {
                  const partId = fact.data.partId;
                  if (typeof partId === "string") { finished.add(partId); drafts.delete(partId); show(); }
                  // Only the turn's reply is the answer: narration written on the way to a tool call (and anything of an
                  // unknown phase, which the protocol reads as narration) is never part of it, and is not shown after it.
                  if (fact.data.phase === "reply") {
                    if (!started) {
                      started = true;
                      yield { type: EventType.TEXT_MESSAGE_START, messageId, role: "assistant" } as AGUIEvent;
                    }
                    // The whole value, never the pieces that came before it: the answer is exactly what Eve completed.
                    yield { type: EventType.TEXT_MESSAGE_CONTENT, messageId, delta: fact.data.value } as AGUIEvent;
                  }
                } else if (fact.type === "turn.paused") {
                  // The chat answers no prompt, and the only one Eve asks is at the conversation's usage ceiling
                  // (agent.ts): the conversation ends there, and the next message starts a new one.
                  ended = true;
                  run.over = true;
                  const ending = run.cursor.sessionId;
                  run.cursor = { line: 0 };
                  if (ending) void fetch(`${PREFIX}/session/${encodeURIComponent(ending)}/end`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => undefined);
                  yield { type: EventType.RUN_ERROR, message: LIMIT_REACHED } as AGUIEvent;
                } else if (fact.type === "turn.settled") {
                  ended = true;
                  run.over = true;
                  const message = errorOf(fact);
                  if (message) yield { type: EventType.RUN_ERROR, message } as AGUIEvent;
                } else if (fact.type === "session.ended") {
                  ended = true;
                  run.over = true;
                  run.cursor = { line: 0 };
                  const message = errorOf(fact);
                  if (message) yield { type: EventType.RUN_ERROR, message } as AGUIEvent;
                }
              }
              if (ended) {
                run.over = true; // the turn is over: a stop pressed now has nothing to cancel
                return;
              }
            }
          }
        } finally {
          live.set(NO_LIVE);
          save();
          if (started) yield { type: EventType.TEXT_MESSAGE_END, messageId } as AGUIEvent;
        }
      },
    },
  };
}
