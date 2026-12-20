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
import { useKeepPlace } from "./keep-place";
import { MAX_MESSAGE_BYTES, MESSAGE_TOO_LONG } from "./limits";
import { pageNow } from "./page-now";
import { useUnsavedWork } from "../../app/layout/unsaved-work";
import { CopyButton, Disclosure, Input, Loading } from "../../ui";
import { ProposalCard, type Proposal } from "./ProposalCard";
import { DownloadCard } from "./DownloadCard";
import type { DownloadOffer } from "./download-file";
import { doneLine } from "./proposal-change";
import { putReplyDraft } from "../mail/drafts";
import "./eve.css";

/** A passing line under the conversation. */
export type ChatNotice = { text: string; error?: boolean };
/** A one-time link, kept in this tab's memory alone until she dismisses it: never stored, logged or sent to Eve. */
export type ChatLink = { id: string; label: string; url: string };
/** A change she can still undo, as the server lists it: it decides for how long. */
export type ChatUndo = { id: string; label: string; text: string };

type Decision = { ok: boolean; label: string; error?: string; result?: { url?: unknown; expires_at?: unknown }; outcome?: { text: string; ok: boolean }; undo?: true; note?: string; proposalId?: string };

const STARTERS = ["What’s waiting on me today?", "Find a member by name", "Show upcoming events", "Which forms are open?"];
const POLL_MS = 2500;
/** The newest changes to undo stand open; older ones fold away, so an hour's worth never buries the conversation. */
const UNDOS_SHOWN = 3;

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
  const [waiting, setWaiting] = React.useState<{ proposals: Proposal[]; undos: ChatUndo[]; downloads: DownloadOffer[] }>({ proposals: [], undos: [], downloads: [] });
  // Reads overlap (the poll, and one after each decision): an answer older than the one drawn is dropped, so a card or
  // an Undo that is gone never comes back for a moment.
  const asked = React.useRef(0);
  const drawn = React.useRef(0);
  /** Reads them again; what she can undo now, or null when that couldn't be read. */
  const refresh = React.useCallback(async (): Promise<ChatUndo[] | null> => {
    const turn = ++asked.current;
    const response = await fetch("/api/eve-proposals").catch(() => null);
    if (!response?.ok) return null;
    const body = await response.json().catch(() => null) as { proposals?: Proposal[]; undos?: ChatUndo[]; downloads?: DownloadOffer[] } | null;
    if (!body?.proposals) return null;
    const undos = body.undos ?? [];
    if (turn > drawn.current) {
      drawn.current = turn;
      setWaiting({ proposals: body.proposals, undos, downloads: body.downloads ?? [] });
    }
    return undos;
  }, []);
  React.useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);
  return { ...waiting, refresh };
}

function Conversation({ open, onClose }: { open: boolean; onClose: () => void }) {
  const messages = useThread((s) => s.messages);
  const isRunning = useThread((s) => s.isRunning);
  const threadError = useThread((s) => s.threadError);
  const processMessage = useThread((s) => s.processMessage);
  const cancelMessage = useThread((s) => s.cancelMessage);
  const queryClient = useQueryClient();
  const { proposals, undos, downloads, refresh } = useProposals();
  const unsaved = useUnsavedWork();
  const [draft, setDraft] = React.useState("");
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<ChatNotice | null>(null);
  // One-time links, kept apart from the passing notice: only her own Dismiss takes one away.
  const [links, setLinks] = React.useState<ChatLink[]>([]);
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
  }, [focusTo, notice, links, undos, proposals]);
  React.useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, proposals, downloads.length, isRunning]);
  useKeepPlace(log);

  const send = (text: string) => {
    const message = text.trim();
    if (!message || isRunning) return;
    // Said here, with her draft kept, rather than cut at the field or lost to the server's refusal.
    if (new TextEncoder().encode(JSON.stringify({ message, page: pageNow() })).length > MAX_MESSAGE_BYTES) {
      setNotice({ text: MESSAGE_TOO_LONG, error: true });
      return;
    }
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
    const left = await refresh();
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
    if (body.ok && url) {
      setLinks((list) => [...list, { id: proposal.id, label: proposal.label, url }]);
      setFocusTo(`link-${proposal.id}`);
    } else if (body.ok && (!did || did.ok) && left?.some((u) => u.id === proposal.id)) {
      // Its Undo line says what was done, so no notice repeats it.
      setFocusTo(`undo-${proposal.id}`);
    } else {
      setNotice(body.ok ? { text: did ? did.text : doneLine(proposal.label, proposal), error: did ? !did.ok : undefined } : { text: body.error ?? "That didn’t work.", error: true });
      setFocusTo("notice");
    }
    tell();
  };

  // Take a reply's text over into the Mail page's own composer: the words stay in this tab (sessionStorage), never in
  // the URL; the proposal is cancelled so it can't be confirmed later and send stale words.
  const openInComposer = async (proposal: Proposal) => {
    const composer = proposal.composer;
    if (!composer) return;
    setBusyId(proposal.id);
    const response = await fetch("/api/eve-proposals", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: proposal.id, decision: "cancel" }),
    }).catch(() => null);
    setBusyId(null);
    if (!response?.ok) {
      setNotice({ text: "The reply couldn’t be moved to Mail, because its card here wasn’t cancelled. Try again.", error: true });
      return;
    }
    putReplyDraft(composer.id, composer.text);
    await refresh();
    window.location.assign(`/admin/mail?message=${encodeURIComponent(composer.id)}`);
  };

  // Undo prepares the change that puts it back, as a new card to confirm: the server reads it from what was there before.
  const undo = async (done: { id: string; label: string }) => {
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

  // A download card goes only on her Dismiss, at the server, so another tab or a reload doesn't bring it back.
  const dismissDownload = async (offer: DownloadOffer) => {
    const response = await fetch("/api/eve-proposals", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: offer.id, decision: "dismiss_download" }),
    }).catch(() => null);
    await refresh();
    if (!response?.ok && response?.status !== 404) {
      setNotice({ text: "That download card couldn’t be dismissed. Try again.", error: true });
      setFocusTo("notice");
      return;
    }
    input.current?.focus();
  };

  const dismissLink = (link: ChatLink) => {
    setLinks((list) => list.filter((l) => l.id !== link.id));
    input.current?.focus();
  };

  return (
    <ChatView
      messages={messages} isRunning={isRunning} threadError={threadError} proposals={proposals} busyId={busyId} notice={notice} links={links} undos={undos}
      downloads={downloads} onDismissDownload={(offer) => void dismissDownload(offer)}
      unsavedPage={unsaved ? window.location.pathname.replace(/\/$/, "") : null} onDismissLink={dismissLink}
      draft={draft} setDraft={setDraft} onSend={send} onStop={() => cancelMessage()} onClose={onClose}
      onDecide={(proposal, decision) => void decide(proposal, decision)} onOpenInComposer={(proposal) => void openInComposer(proposal)} onUndo={(done) => void undo(done)} logRef={log} inputRef={input}
    />
  );
}

export type ChatViewProps = {
  messages: Message[]; isRunning: boolean; threadError?: { message: string } | null; proposals: Proposal[]; busyId: string | null;
  notice: ChatNotice | null; links?: ChatLink[]; undos: ChatUndo[];
  /** The download cards Eve made her, as the server lists them: Download fetches from the page's own download. */
  downloads?: DownloadOffer[]; onDismissDownload?: (offer: DownloadOffer) => void;
  /** The open page's path while it has unsaved edits: a card for the record it edits warns. */
  unsavedPage?: string | null;
  draft: string; setDraft: (draft: string) => void;
  onSend: (text: string) => void; onStop: () => void; onClose: () => void;
  onDecide: (proposal: Proposal, decision: "confirm" | "cancel") => void; onOpenInComposer?: (proposal: Proposal) => void; onUndo: (done: ChatUndo) => void; onDismissLink?: (link: ChatLink) => void;
  logRef?: React.Ref<HTMLDivElement>; inputRef?: React.Ref<HTMLTextAreaElement>;
};

/** The chat as drawn: its head, the conversation with Eve's cards and notices, and the message field. No reads, no writes. */
export function ChatView({
  messages, isRunning, threadError, proposals, busyId, notice, links = [], undos, downloads = [], onDismissDownload, unsavedPage = null, draft, setDraft, onSend, onStop, onClose, onDecide, onOpenInComposer, onUndo, onDismissLink, logRef, inputRef,
}: ChatViewProps) {
  const visible = messages.filter((m) => m.role === "user" || m.role === "assistant");
  const last = visible[visible.length - 1];
  const earlier = undos.slice(0, -UNDOS_SHOWN);
  const undoLine = (u: ChatUndo) => (
    <div key={u.id} className="eve-done">
      <p tabIndex={-1} data-focus={`undo-${u.id}`}>{u.text}</p>
      <Button variant="outline" size="sm" aria-label={`Undo: ${u.label}`} disabled={busyId === u.id} onClick={() => onUndo(u)}>Undo</Button>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="eve-head">
        <div className="min-w-0">
          <h2 className="eve-title">Eve</h2>
          <p className="text-xs text-muted-foreground">Nothing changes until you confirm it.</p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close Eve" onClick={onClose}><X /></Button>
      </header>

      <div ref={logRef} role="log" aria-label="Conversation with Eve" aria-live="polite" tabIndex={0} className="eve-log">
        {visible.length === 0 && (
          <div className="flex flex-col gap-3">
            <p className="text-sm">Hi, I’m Eve. Ask me anything about the club, or tell me what to change.</p>
            <div className="flex flex-col items-start gap-2">
              {STARTERS.map((starter) => (
                <Button key={starter} variant="outline" size="sm" className="h-auto whitespace-normal py-1.5 text-left" onClick={() => onSend(starter)}>{starter}</Button>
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
          return <div key={message.id} className="eve-answer"><Answer text={text} streaming={isRunning && message === last} onSend={onSend} /></div>;
        })}
        {isRunning && <Loading>Eve is working…</Loading>}
        {proposals.map((proposal) => (
          <ProposalCard key={proposal.id} proposal={proposal} busy={busyId === proposal.id} unsaved={!!proposal.page && proposal.page === unsavedPage} onDecide={(decision) => onDecide(proposal, decision)}
            onOpenInComposer={onOpenInComposer && (() => onOpenInComposer(proposal))} />
        ))}
        {downloads.map((offer) => <DownloadCard key={offer.id} offer={offer} onDismiss={() => onDismissDownload?.(offer)} />)}
        {notice && (
          <div role={notice.error ? "alert" : "status"} tabIndex={-1} data-focus="notice" className={notice.error ? "eve-warn" : "eve-notice"}>
            <p>{notice.text}</p>
          </div>
        )}
        {links.map((link) => (
          <div key={link.id} role="group" aria-label={`One-time link: ${link.label}`} tabIndex={-1} data-focus={`link-${link.id}`} className="eve-once">
            <p>Done: {link.label}. This link is shown only here: copy it before you dismiss it, reload or leave the admin pages.</p>
            <div className="eve-link">
              <Input compact locked aria-label="One-time link" value={link.url} onFocus={(e) => e.currentTarget.select()} />
              <CopyButton value={link.url}>Copy link</CopyButton>
            </div>
            <Button variant="outline" size="sm" className="self-end" aria-label={`Dismiss the link: ${link.label}`} onClick={() => onDismissLink?.(link)}>Dismiss</Button>
          </div>
        ))}
        {earlier.length > 0 && (
          <Disclosure className="eve-earlier" label={`${earlier.length} earlier ${earlier.length === 1 ? "change" : "changes"} you can undo`}>{earlier.map(undoLine)}</Disclosure>
        )}
        {undos.slice(-UNDOS_SHOWN).map(undoLine)}
        {threadError && <p role="alert" className="eve-warn">{threadError.message}</p>}
      </div>

      <form className="eve-compose" onSubmit={(event) => { event.preventDefault(); onSend(draft); }}>
        <Textarea
          ref={inputRef}
          aria-label="Message Eve"
          placeholder="Ask Eve…"
          rows={1}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            // 229: in Safari the Enter that confirms a typed candidate comes after the composition has ended.
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault();
              onSend(draft);
            }
          }}
          className="max-h-32 min-h-10 resize-none text-sm"
        />
        {isRunning
          ? <Button type="button" size="icon" variant="outline" aria-label="Stop Eve" onClick={onStop}><Square /></Button>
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
