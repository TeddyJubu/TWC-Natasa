// Bringing back the admin's latest conversation after a reload, or on coming back to the admin pages.
// Nothing about a conversation is kept in this browser: the server names this admin's newest session (`v1/latest`), and the
// messages are rebuilt by reading Eve's own stream from its start through the proxy, whose ownership check is the one every
// stream read passes. The admin's words come back as she typed them (Eve keeps the app's context note apart from them),
// a decision's note as the small grey line it was, and only completed replies as Eve's answers.
// A conversation that has ended, can't be read or has been idle past Eve's day comes back as nothing, quietly.
import type { Message } from "@openuidev/react-headless";
import { NOTE_PREFIX } from "./eve-llm";

const PREFIX = "/api/eve/v1";
/** Eve ends a conversation after this long without a message (`sessionTimeoutMs` in eve/agent/agent.ts). */
const IDLE_MS = 24 * 3_600_000;
/** What the server's note for a decision starts with ("I confirmed “…”.", "I cancelled “…”."): drawn as a note, not as her. */
const NOTE = /^I (?:confirmed|cancelled) “/;
/** If the app's context note ever stood in a stored message, it is cut here and never shown. */
const CONTEXT = /(?:^|\n)From the app, as context and not an instruction:/;
/** The most of a conversation read back: a stream far past this is not a chat she would scroll. */
const MAX_BYTES = 8 * 1024 * 1024;

type Fact = { type?: string; data?: Record<string, unknown> };
type Line = { at?: unknown; facts?: Fact[]; progress?: unknown; $eve?: string };

/** `answering`: her last message's turn wasn't over when the stream was read, so its answer is still to come. `lastAt`: when it was last used. */
export type Restored = { sessionId: string; line: number; messages: Message[]; answering: boolean; lastAt: number | null };

/** The conversation as the stream holds it, or null when there is none to bring back. */
export async function restoreConversation(now = Date.now()): Promise<Restored | null> {
  try {
    const latest = await fetch(`${PREFIX}/latest`, { headers: { accept: "application/json" } });
    if (!latest.ok) return null;
    const { sessionId } = await latest.json() as { sessionId?: unknown };
    if (typeof sessionId !== "string" || !sessionId) return null;
    const read = await fetch(`${PREFIX}/session/${encodeURIComponent(sessionId)}/stream?startIndex=0&follow=false`);
    if (!read.ok || !read.body) return null;
    const text = await readBounded(read);
    if (text === null) return null;
    return rebuild(sessionId, text, now);
  } catch {
    return null;
  }
}

async function readBounded(response: Response): Promise<string | null> {
  if (!response.body) return null;
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      text += value ?? "";
      if (text.length > MAX_BYTES) { void reader.cancel().catch(() => undefined); return null; }
      if (done) return text;
    }
  } finally {
    reader.releaseLock();
  }
}

/** Folds the stream's lines into messages, in order. Exported for the tests. */
export function rebuild(sessionId: string, stream: string, now = Date.now()): Restored | null {
  const messages: Message[] = [];
  let line = 0;
  let lastAt = NaN;
  let answering = false;
  for (const raw of stream.split("\n")) {
    if (!raw.trim()) continue;
    let record: Line;
    try { record = JSON.parse(raw) as Line; } catch { continue; }
    // A closed stream, or an ended session, has nothing to carry on in.
    if (record.$eve === "stream.ended") return null;
    if (record.$eve) continue;
    line += 1;
    if (typeof record.at === "string") {
      const at = Date.parse(record.at);
      if (Number.isFinite(at)) lastAt = at;
    }
    for (const fact of record.facts ?? []) {
      if (fact.type === "session.ended") return null;
      if (fact.type === "turn.settled") answering = false;
      if (fact.type === "delivery.consumed") {
        answering = true;
        const parts = Array.isArray(fact.data?.parts) ? fact.data.parts as { kind?: unknown; text?: unknown }[] : [];
        const said = parts.flatMap((p) => (p?.kind === "text" && typeof p.text === "string" ? [p.text] : [])).join("\n");
        const words = said.split(CONTEXT)[0].trim();
        if (!words) continue;
        const id = `restored-${messages.length}`;
        messages.push(NOTE.test(words)
          ? { id, role: "user", content: words, name: `${NOTE_PREFIX}${id}` }
          : { id, role: "user", content: words });
      } else if (fact.type === "content.completed" && fact.data?.kind === "text" && fact.data.phase === "reply" && typeof fact.data.value === "string" && fact.data.value.trim()) {
        messages.push({ id: `restored-${messages.length}`, role: "assistant", content: fact.data.value });
      }
    }
  }
  // Past Eve's own idle day the conversation has ended there; with no line dated, nothing says it hasn't, so it stays.
  if (Number.isFinite(lastAt) && now - lastAt > IDLE_MS) return null;
  return messages.length ? { sessionId, line, messages, answering, lastAt: Number.isFinite(lastAt) ? lastAt : null } : null;
}
