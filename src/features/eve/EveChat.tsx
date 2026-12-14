// Eve's chat panel: OpenUI's headless chat, answers rendered with the shadcn component library, and the confirm cards.
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChatProvider, useThread, type Message } from "@openuidev/react-headless";
import { BuiltinActionType, Renderer, type ActionEvent } from "@openuidev/react-lang";
import { ArrowUp, Square, X } from "lucide-react";
import { shadcnChatLibrary } from "./genui";
import { SafeMarkdown } from "./genui/components/markdown-renderer";
import { isSitePath } from "./genui/safe";
import { Button } from "./genui/ui/button";
import { Textarea } from "./genui/ui/textarea";
import { createEveLLM, NOTE_PREFIX } from "./eve-llm";
import { ProposalCard, type Proposal } from "./ProposalCard";
import { changeOf } from "./proposal-change";
import "./eve.css";

type Decision = { ok: boolean; label: string; error?: string; result?: { url?: unknown; expires_at?: unknown }; outcome?: { text: string; ok: boolean }; undo?: true; note?: string; proposalId?: string };

const STARTERS = ["What’s waiting on me today?", "Find a member by name", "Show upcoming events", "Which forms are open?"];
const POLL_MS = 2500;
/** How long Undo stays offered after a change: the server's own limit (UNDO_MS in eve.server.ts). */
const UNDO_MS = 15 * 60_000;

const textOf = (message: Message): string => {
  const content = message.content as unknown;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (part && typeof part === "object" && "text" in part ? String(part.text ?? "") : "")).join("\n");
};

/** OpenUI Lang starts with a `root =` statement; everything else Eve writes is plain markdown. */
const isOpenUi = (text: string) => /^\s*root\s*=/m.test(text);

function Answer({ text, streaming, onSend }: { text: string; streaming: boolean; onSend: (message: string) => void }) {
  const onAction = (event: ActionEvent) => {
    if (event.type === BuiltinActionType.OpenUrl) {
      if (isSitePath(event.params.url)) window.location.assign(event.params.url);
      return;
    }
    if (event.type === BuiltinActionType.ContinueConversation && event.humanFriendlyMessage) onSend(event.humanFriendlyMessage);
  };
  if (isOpenUi(text)) return <Renderer response={text} library={shadcnChatLibrary} isStreaming={streaming} onAction={onAction} />;
  return <div className="eve-prose"><SafeMarkdown text={text} /></div>;
}

function useProposals() {
  const [proposals, setProposals] = React.useState<Proposal[]>([]);
  const refresh = React.useCallback(async () => {
    const response = await fetch("/api/eve-proposals").catch(() => null);
    if (!response?.ok) return;
    const body = await response.json().catch(() => null) as { proposals?: Proposal[] } | null;
    if (body?.proposals) setProposals(body.proposals);
  }, []);
  React.useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);
  return { proposals, refresh };
}

function Conversation({ open, onClose }: { open: boolean; onClose: () => void }) {
  const messages = useThread((s) => s.messages);
  const isRunning = useThread((s) => s.isRunning);
  const threadError = useThread((s) => s.threadError);
  const processMessage = useThread((s) => s.processMessage);
  const cancelMessage = useThread((s) => s.cancelMessage);
  const queryClient = useQueryClient();
  const { proposals, refresh } = useProposals();
  const [draft, setDraft] = React.useState("");
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<{ text: string; url?: string; error?: boolean } | null>(null);
  // Changes she can still undo, kept apart from the passing notice so a next message doesn't take Undo away.
  const [undos, setUndos] = React.useState<{ id: string; label: string; text: string; until: number }[]>([]);
  // Where focus goes once a decision's answer is drawn (its outcome line, its Undo line or the card Undo made), so a
  // keyboard never falls out of the panel when the pressed button goes away.
  const [focusTo, setFocusTo] = React.useState<string | null>(null);
  const log = React.useRef<HTMLDivElement>(null);
  const input = React.useRef<HTMLTextAreaElement>(null);

  // Every open lands in the message field (ADM-13). The panel may be shown a frame after it is opened: tried again then,
  // unless focus is in the panel by now.
  React.useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const frame = window.requestAnimationFrame(() => {
      if (!input.current?.closest(".eve-root")?.contains(document.activeElement)) input.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);
  React.useEffect(() => {
    if (!focusTo) return;
    const target = log.current?.querySelector<HTMLElement>(`[data-focus="${focusTo}"]`) ?? log.current?.querySelector<HTMLElement>('[data-focus="notice"]');
    if (!target) return;
    target.focus();
    setFocusTo(null);
  }, [focusTo, notice, undos, proposals]);
  React.useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, proposals, isRunning]);
  // A shorter log (a phone's keyboard, a message growing a line) keeps the lines above the message field in view.
  React.useEffect(() => {
    const el = log.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let height = el.clientHeight;
    const watch = new ResizeObserver(() => {
      el.scrollTop += height - el.clientHeight;
      height = el.clientHeight;
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const send = (text: string) => {
    const message = text.trim();
    if (!message || isRunning) return;
    setNotice(null);
    setDraft("");
    void processMessage({ role: "user", content: message });
  };

  const decide = async (proposal: Proposal, decision: "confirm" | "cancel") => {
    setBusyId(proposal.id);
    setNotice(null);
    const response = await fetch("/api/eve-proposals", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: proposal.id, decision, ...(decision === "confirm" ? { seen: proposal.seen } : {}) }),
    }).catch(() => null);
    const body = await response?.json().catch(() => null) as (Decision & { error?: string }) | null | undefined;
    setBusyId(null);
    await refresh();
    // Eve is told what she decided, in the server's words for this proposal: shown as a note, not as the admin's message.
    const tell = () => {
      if (!isRunning && body?.note) void processMessage({ role: "user", content: body.note, name: `${NOTE_PREFIX}${proposal.id}` });
    };
    if (!response?.ok || !body) {
      setNotice({ text: body?.error ?? "That didn’t go through. Nothing was changed.", error: true });
      setFocusTo("notice");
      return;
    }
    if (decision === "cancel") {
      setNotice({ text: `Cancelled: ${proposal.label}.` });
      setFocusTo("notice");
      tell();
      return;
    }
    await queryClient.invalidateQueries();
    const url = typeof body.result?.url === "string" ? body.result.url : undefined;
    // What the change really did (an email that didn't go included), never a bare "Done" over it; otherwise what it
    // acted on and what changed, as the card said.
    const did = body.outcome;
    const change = changeOf(proposal);
    const done = `Done: ${proposal.label}.${change ? ` ${change}.` : ""}`;
    const undoable = body.ok && body.undo && !url && (!did || did.ok);
    if (undoable) {
      // Its Undo line says what was done, so no second notice repeats it.
      setNotice(null);
      setUndos((list) => [...list, { id: proposal.id, label: proposal.label, text: did ? `${did.text}${change ? ` ${change}.` : ""}` : done, until: Date.now() + UNDO_MS }]);
      setFocusTo(`undo-${proposal.id}`);
    } else {
      setNotice(body.ok
        ? { text: url ? `Done: ${proposal.label}. This link is shown only once.` : did ? did.text : done, url, error: did ? !did.ok : undefined }
        : { text: body.error ?? "That didn’t work.", error: true });
      if (body.ok && body.undo) setUndos((list) => [...list, { id: proposal.id, label: proposal.label, text: done, until: Date.now() + UNDO_MS }]);
      setFocusTo("notice");
    }
    tell();
  };

  // Undo prepares the change that puts it back, as a new card to confirm: the server reads it from what was there before.
  const undo = async (done: { id: string; label: string }) => {
    setUndos((list) => list.filter((u) => u.id !== done.id));
    setBusyId(done.id);
    const response = await fetch("/api/eve-proposals", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: done.id, decision: "undo" }),
    }).catch(() => null);
    const body = await response?.json().catch(() => null) as { error?: string; proposalId?: string } | null | undefined;
    setBusyId(null);
    await refresh();
    setNotice(response?.ok ? { text: `Undo of “${done.label}” is ready below. Confirm it to put things back.` } : { text: body?.error ?? "That couldn’t be undone from here.", error: true });
    setFocusTo(response?.ok && body?.proposalId ? `card-${body.proposalId}` : "notice");
  };

  const visible = messages.filter((m) => m.role === "user" || m.role === "assistant");
  const last = visible[visible.length - 1];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="eve-head">
        <div className="min-w-0">
          <h2 className="eve-title">Eve</h2>
          <p className="text-xs text-muted-foreground">Nothing changes until you confirm it.</p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close Eve" onClick={onClose}><X /></Button>
      </header>

      <div ref={log} role="log" aria-label="Conversation with Eve" aria-live="polite" tabIndex={0} className="eve-log">
        {visible.length === 0 && (
          <div className="flex flex-col gap-3">
            <p className="text-sm">Hi, I’m Eve. Ask me anything about the club, or tell me what to change.</p>
            <div className="flex flex-col items-start gap-2">
              {STARTERS.map((starter) => (
                <Button key={starter} variant="outline" size="sm" className="h-auto whitespace-normal py-1.5 text-left" onClick={() => send(starter)}>{starter}</Button>
              ))}
            </div>
          </div>
        )}
        {visible.map((message) => {
          const text = textOf(message);
          if (message.role === "user") {
            return message.name?.startsWith(NOTE_PREFIX)
              ? <p key={message.id} className="eve-system">{text}</p>
              : <p key={message.id} className="eve-user">{text}</p>;
          }
          if (!text.trim()) return null;
          return <div key={message.id} className="eve-answer"><Answer text={text} streaming={isRunning && message === last} onSend={send} /></div>;
        })}
        {isRunning && <p role="status" className="text-sm text-muted-foreground">Eve is working…</p>}
        {proposals.map((proposal) => (
          <ProposalCard key={proposal.id} proposal={proposal} busy={busyId === proposal.id} onDecide={(decision) => void decide(proposal, decision)} />
        ))}
        {notice && (
          <div role={notice.error ? "alert" : "status"} tabIndex={-1} data-focus="notice" className={notice.error ? "eve-warn" : "eve-notice"}>
            <p>{notice.text}</p>
            {notice.url && <input readOnly aria-label="One-time link" value={notice.url} onFocus={(e) => e.currentTarget.select()} className="eve-link" />}
          </div>
        )}
        {undos.filter((u) => u.until > Date.now()).map((u) => (
          <div key={u.id} className="eve-done">
            <p tabIndex={-1} data-focus={`undo-${u.id}`}>{u.text}</p>
            <Button variant="outline" size="sm" aria-label={`Undo: ${u.label}`} disabled={busyId === u.id} onClick={() => void undo(u)}>Undo</Button>
          </div>
        ))}
        {threadError && <p role="alert" className="eve-warn">{threadError.message}</p>}
      </div>

      <form className="eve-compose" onSubmit={(event) => { event.preventDefault(); send(draft); }}>
        <Textarea
          ref={input}
          aria-label="Message Eve"
          placeholder="Ask Eve…"
          rows={1}
          maxLength={8000}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send(draft);
            }
          }}
          className="max-h-32 min-h-10 resize-none text-sm"
        />
        {isRunning
          ? <Button type="button" size="icon" variant="outline" aria-label="Stop Eve" onClick={() => cancelMessage()}><Square /></Button>
          : <Button type="submit" size="icon" aria-label="Send message" disabled={!draft.trim()}><ArrowUp /></Button>}
      </form>
    </div>
  );
}

export default function EveChat({ open = true, onClose }: { open?: boolean; onClose: () => void }) {
  const llm = React.useMemo(() => createEveLLM(), []);
  return (
    <div className="eve-root h-full">
      <ChatProvider llm={llm}>
        <Conversation open={open} onClose={onClose} />
      </ChatProvider>
    </div>
  );
}
