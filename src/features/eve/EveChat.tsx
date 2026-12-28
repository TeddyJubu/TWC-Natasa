// Eve's chat panel: OpenUI's headless chat, answers rendered with the shadcn component library, and the confirm cards.
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChatProvider, useThread, type Message } from "@openuidev/react-headless";
import { BuiltinActionType, Renderer, type ActionEvent } from "@openuidev/react-lang";
import { ArrowUp, Square, X } from "lucide-react";
import { shadcnChatLibrary } from "./genui";
import { SafeMarkdown } from "./genui/components/markdown-renderer";
import { openSitePath } from "./site-nav";
import { Button } from "./genui/ui/button";
import { Textarea } from "./genui/ui/textarea";
import { createEveLLM, NOTE_PREFIX, UPLOAD_PREFIX, type EveLLM, type Live } from "./eve-llm";
import { restoreConversation } from "./eve-restore";
import { useKeepPlace } from "./keep-place";
import { answerParts } from "./answer-parts";
import { MAX_MESSAGE_BYTES, MESSAGE_TOO_LONG } from "./limits";
import { pageNow } from "./page-now";
import { FLYER_MESSAGE, notAPicture, PICTURE_ACCEPT, prepareUpload, READS_PICTURE, sendUpload, UPLOAD_KINDS, type EveUploadKind, type EveUploadMeta } from "./uploads-client";
import { useUnsavedWork } from "../../app/layout/unsaved-work";
import { Button as UiButton, CopyButton, Disclosure, FileButton, FileRow, FilterPills, Input, Loading } from "../../ui";
import { ProposalCard, type Proposal } from "./ProposalCard";
import { DownloadCard } from "./DownloadCard";
import type { DownloadOffer } from "./download-file";
import { doneLine } from "./proposal-change";
import { TodayBrief, type BriefView } from "./TodayBrief";
import { todayBriefQuery } from "./today-query";
import { putReplyDraft } from "../mail/drafts";
import { dayKey } from "../cal/time";
import "./eve.css";

/** A passing line under the conversation. */
export type ChatNotice = { text: string; error?: boolean };
/** A one-time link, kept in this tab's memory alone until she dismisses it: never stored, logged or sent to Eve. */
export type ChatLink = { id: string; label: string; url: string };
/** A change she can still undo, as the server lists it: it decides for how long. */
export type ChatUndo = { id: string; label: string; text: string };
/**
 * One picture attached in the chat: waiting for her to say what it is for, being shrunk and uploaded, uploaded with its
 * opaque id, or refused with why. `file` is kept while she can still answer (or answer again, after a refusal).
 */
export type PendingUpload = { key: string; file?: File; kind?: EveUploadKind; name: string; preview?: string; bytes?: number; upload?: EveUploadMeta; busy: boolean; error?: string };

type Decision = { ok: boolean; label: string; error?: string; result?: { url?: unknown; expires_at?: unknown }; outcome?: { text: string; ok: boolean }; undo?: true; note?: string; proposalId?: string };

// "What’s waiting on me today?" is the brief above them (TodayBrief), which needs no model call.
const STARTERS = ["Find a member by name", "Show upcoming events", "Which forms are open?"];
const POLL_MS = 2500;
/** The newest changes to undo stand open; older ones fold away, so an hour's worth never buries the conversation. */
const UNDOS_SHOWN = 3;

const textOf = (message: Message): string => {
  const content = message.content as unknown;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (part && typeof part === "object" && "text" in part ? String(part.text ?? "") : "")).join("\n");
};

function Answer({ text, streaming, onSend }: { text: string; streaming: boolean; onSend: (message: string) => void }) {
  const onAction = (event: ActionEvent) => {
    if (event.type === BuiltinActionType.OpenUrl) {
      openSitePath(event.params.url);
      return;
    }
    if (event.type === BuiltinActionType.ContinueConversation && event.humanFriendlyMessage) onSend(event.humanFriendlyMessage);
  };
  const { before, card, after } = answerParts(text, streaming);
  return (
    <>
      {before && <div className="eve-prose"><SafeMarkdown text={before} /></div>}
      {card && <Renderer response={card} library={shadcnChatLibrary} isStreaming={streaming} onAction={onAction} />}
      {after && <div className="eve-prose"><SafeMarkdown text={after} /></div>}
    </>
  );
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

/** An answer that was on its way when the page was left is looked for this often, for this long. */
const CATCH_UP_EVERY_MS = 2_000;
const CATCH_UP_MS = 5 * 60_000;
const nyDay = (at: number) => dayKey(new Date(at).toISOString(), "America/New_York");

function Conversation({ llm, open, onClose }: { llm: EveLLM; open: boolean; onClose: () => void }) {
  const messages = useThread((s) => s.messages);
  const setMessages = useThread((s) => s.setMessages);
  const live = React.useSyncExternalStore(llm.live.subscribe, llm.live.get, llm.live.get);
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
  const [pending, setPending] = React.useState<PendingUpload[]>([]);
  const pendingNow = React.useRef<PendingUpload[]>([]);
  const log = React.useRef<HTMLDivElement>(null);
  const input = React.useRef<HTMLTextAreaElement>(null);

  const updatePending = React.useCallback((change: (list: PendingUpload[]) => PendingUpload[]) => {
    pendingNow.current = change(pendingNow.current);
    setPending(pendingNow.current);
  }, []);
  const patchPending = React.useCallback((key: string, patch: Partial<PendingUpload>) => updatePending((list) => list.map((p) => (p.key === key ? { ...p, ...patch } : p))), [updatePending]);
  const dropPending = React.useCallback((key: string) => updatePending((list) => list.filter((p) => {
    if (p.key === key && p.preview) URL.revokeObjectURL?.(p.preview);
    return p.key !== key;
  })), [updatePending]);
  const preparing = React.useRef(Promise.resolve());
  // Nothing is sent until she says what a picture is for: the size it is shrunk to and the route it goes through both
  // depend on it, and Eve refuses one of the wrong kind.
  const addFiles = React.useCallback((files: File[]) => {
    updatePending((list) => [...list, ...files.map((file): PendingUpload => {
      const row = { key: crypto.randomUUID(), name: file.name, busy: false };
      const error = notAPicture(file);
      if (error) return { ...row, error };
      return { ...row, file, bytes: file.size, preview: typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : undefined };
    })]);
  }, [updatePending]);
  // One at a time: decoding several phone photos together could exhaust a phone.
  const chooseKind = React.useCallback((key: string, kind: EveUploadKind) => {
    const picked = pendingNow.current.find((p) => p.key === key && !p.busy)?.file;
    if (!picked) return;
    patchPending(key, { kind, busy: true, error: undefined });
    // The pills go with her answer: what she does next is write the message.
    input.current?.focus();
    preparing.current = preparing.current.then(async () => {
      if (!pendingNow.current.some((p) => p.key === key)) return;
      try {
        const file = await prepareUpload(picked, kind);
        if (!pendingNow.current.some((p) => p.key === key)) return;
        patchPending(key, { bytes: file.size });
        const upload = await sendUpload(file, kind);
        patchPending(key, { upload, file: undefined, busy: false });
      } catch (error) {
        patchPending(key, { busy: false, error: error instanceof Error ? error.message : "That picture couldn’t be attached." });
      }
    });
  }, [patchPending]);
  React.useEffect(() => () => {
    for (const p of pendingNow.current) if (p.preview) URL.revokeObjectURL?.(p.preview);
    pendingNow.current = [];
  }, []);

  // A reload, or coming back to the admin pages, brings back the conversation the server kept for this admin (eve-restore.ts):
  // read from Eve's own stream through the proxy, never from this browser. It starts empty, quietly, when there is none.
  // Left while Eve was still answering, it is read again until that answer is in, or she writes.
  const [restoring, setRestoring] = React.useState(true);
  const [catchingUp, setCatchingUp] = React.useState(false);
  const said = React.useRef(false);
  // A conversation last used on an earlier New York day opens on today's brief below it, until she writes.
  const lastUsed = React.useRef<number | null>(null);
  const [newDay, setNewDay] = React.useState(false);
  React.useEffect(() => {
    if (open && lastUsed.current !== null) setNewDay(nyDay(lastUsed.current) !== nyDay(Date.now()));
  }, [open]);
  // The brief is read when such a chat is opened (again), never on a timer, and without asking the model.
  const wantsBrief = !restoring && (messages.length === 0 || newDay);
  const brief = useQuery({ ...todayBriefQuery, refetchOnWindowFocus: false, refetchOnReconnect: false, ...(open && wantsBrief ? {} : { enabled: false }) });
  const briefView: BriefView = brief.data ? { state: "ready", brief: brief.data } : brief.isError ? { state: "failed" } : { state: "loading" };
  React.useEffect(() => {
    let stale = false;
    let timer: number | undefined;
    const until = Date.now() + CATCH_UP_MS;
    const read = async () => {
      const back = await restoreConversation();
      if (stale) return;
      setRestoring(false);
      // A message sent while it was being read is a conversation already: nothing is put over it.
      const more = !!back?.answering && !said.current && Date.now() < until;
      setCatchingUp(more);
      if (!back || said.current) return;
      llm.resume(back.sessionId, back.line);
      setMessages(back.messages);
      lastUsed.current = back.lastAt;
      setNewDay(!more && back.lastAt !== null && nyDay(back.lastAt) !== nyDay(Date.now()));
      if (more) timer = window.setTimeout(() => void read(), CATCH_UP_EVERY_MS);
    };
    void read();
    return () => { stale = true; window.clearTimeout(timer); };
  }, [llm, setMessages]);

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
    if (!el) return;
    // An empty chat stays at its top, where the brief starts; an older day's conversation opens at the brief below it.
    const today = newDay ? el.querySelector(".eve-new-day") : null;
    if (today) el.scrollTop += today.getBoundingClientRect().top - el.getBoundingClientRect().top - 12;
    else if (messages.length || proposals.length || downloads.length) el.scrollTop = el.scrollHeight;
  }, [messages, proposals, downloads.length, isRunning, live, newDay, briefView.state]);
  useKeepPlace(log);

  const send = (text: string) => {
    // A flyer says what to do with it, so it may go with no words of her own.
    const message = text.trim() || (pending.some((p) => p.upload?.kind === "event-flyer") ? FLYER_MESSAGE : "");
    if (!message || isRunning) return;
    if (pending.some((p) => !p.upload)) return;
    const ids = pending.flatMap((p) => (p.upload ? [p.upload.id] : []));
    // Said here, with her draft kept, rather than cut at the field or lost to the server's refusal.
    if (new TextEncoder().encode(JSON.stringify({ message, page: pageNow(), ...(ids.length ? { uploads: ids } : {}) })).length > MAX_MESSAGE_BYTES) {
      setNotice({ text: MESSAGE_TOO_LONG, error: true });
      return;
    }
    said.current = true;
    lastUsed.current = Date.now();
    setNewDay(false);
    setCatchingUp(false);
    setNotice(null);
    setDraft("");
    for (const p of pendingNow.current) if (p.preview) URL.revokeObjectURL?.(p.preview);
    pendingNow.current = [];
    setPending([]);
    void processMessage({ role: "user", content: message, ...(ids.length ? { name: `${UPLOAD_PREFIX}${ids.join(",")}` } : {}) });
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

  // A new conversation: the old one is ended at Eve and forgotten, and the chat starts empty. Not while an answer is running.
  const startOver = async () => {
    if (isRunning) return;
    said.current = true;
    lastUsed.current = null;
    setNewDay(false);
    setCatchingUp(false);
    await llm.end();
    setMessages([]);
    setNotice(null);
    setLinks([]);
    input.current?.focus();
  };

  const dismissLink = (link: ChatLink) => {
    setLinks((list) => list.filter((l) => l.id !== link.id));
    input.current?.focus();
  };

  return (
    <ChatView
      messages={messages} live={live} restoring={restoring} catchingUp={catchingUp} onNew={() => void startOver()} isRunning={isRunning} threadError={threadError} proposals={proposals} busyId={busyId} notice={notice} links={links} undos={undos}
      brief={wantsBrief ? briefView : undefined} onRetryBrief={() => void brief.refetch()} downloads={downloads} onDismissDownload={(offer) => void dismissDownload(offer)}
      unsavedPage={unsaved ? window.location.pathname.replace(/\/$/, "") : null} onDismissLink={dismissLink}
      draft={draft} setDraft={setDraft} onSend={send} onStop={() => cancelMessage()} onClose={onClose}
      pending={pending} onAddFiles={addFiles} onChooseKind={chooseKind} onRemovePending={(key) => { dropPending(key); input.current?.focus(); }}
      onDecide={(proposal, decision) => void decide(proposal, decision)} onOpenInComposer={(proposal) => void openInComposer(proposal)} onUndo={(done) => void undo(done)} logRef={log} inputRef={input}
    />
  );
}

export type ChatViewProps = {
  messages: Message[]; isRunning: boolean;
  /** The step Eve is on and the text arriving, while she writes (eve-llm.ts): the draft is not yet the answer. */
  live?: Live;
  /** The conversation the server kept is being read: nothing is offered until it is in, or known to be none. */
  restoring?: boolean;
  /** Eve was still answering when the conversation was read back: said so until that answer is in. */
  catchingUp?: boolean;
  /** Ends this conversation and starts empty; unavailable while an answer is running. */
  onNew?: () => void; threadError?: { message: string } | null; proposals: Proposal[]; busyId: string | null;
  notice: ChatNotice | null; links?: ChatLink[]; undos: ChatUndo[];
  /** The download cards Eve made her, as the server lists them: Download fetches from the page's own download. */
  downloads?: DownloadOffer[]; onDismissDownload?: (offer: DownloadOffer) => void;
  /** The "Today" brief the empty chat, or one from an earlier day, opens on (left out, none is drawn); `onRetryBrief` asks for it again. */
  brief?: BriefView; onRetryBrief?: () => void;
  /** The open page's path while it has unsaved edits: a card for the record it edits warns. */
  unsavedPage?: string | null;
  draft: string; setDraft: (draft: string) => void;
  onSend: (text: string) => void; onStop: () => void; onClose: () => void;
  pending?: PendingUpload[]; onAddFiles?: (files: File[]) => void; onChooseKind?: (key: string, kind: EveUploadKind) => void; onRemovePending?: (key: string) => void;
  onDecide: (proposal: Proposal, decision: "confirm" | "cancel") => void; onOpenInComposer?: (proposal: Proposal) => void; onUndo: (done: ChatUndo) => void; onDismissLink?: (link: ChatLink) => void;
  logRef?: React.Ref<HTMLDivElement>; inputRef?: React.Ref<HTMLTextAreaElement>;
};

/** The chat as drawn: its head, the conversation with Eve's cards and notices, and the message field. No reads, no writes. */
export function ChatView({
  messages, isRunning, live = { label: null, draft: "" }, restoring = false, catchingUp = false, onNew, threadError, proposals, busyId, notice, links = [], undos, brief, onRetryBrief, downloads = [], onDismissDownload, unsavedPage = null, draft, setDraft, onSend, onStop, onClose,
  pending = [], onAddFiles, onChooseKind, onRemovePending, onDecide, onOpenInComposer, onUndo, onDismissLink, logRef, inputRef,
}: ChatViewProps) {
  const dragDepth = React.useRef(0);
  const shown = React.useDeferredValue(live.draft);
  const [dragging, setDragging] = React.useState(false);
  const leaveDrop = () => { dragDepth.current = 0; setDragging(false); };
  const attachmentsBlock = pending.some((p) => !p.upload);
  const flyerAttached = pending.some((p) => p.upload?.kind === "event-flyer");
  const kindOf = (p?: PendingUpload) => UPLOAD_KINDS.find((option) => option.value === p?.kind);
  const visible = messages.filter((m) => m.role === "user" || m.role === "assistant");
  const earlier = undos.slice(0, -UNDOS_SHOWN);
  const undoLine = (u: ChatUndo) => (
    <div key={u.id} className="eve-done">
      <p tabIndex={-1} data-focus={`undo-${u.id}`}>{u.text}</p>
      <Button variant="outline" size="sm" aria-label={`Undo: ${u.label}`} disabled={busyId === u.id} onClick={() => onUndo(u)}>Undo</Button>
    </div>
  );

  return (
    <div
      className="eve-chat flex h-full min-h-0 flex-col" data-drop={dragging || undefined}
      onDragEnter={(event) => { if (event.dataTransfer.types.includes("Files")) { dragDepth.current += 1; setDragging(true); } }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={() => { dragDepth.current -= 1; if (dragDepth.current <= 0) leaveDrop(); }}
      onDrop={(event) => {
        event.preventDefault();
        leaveDrop();
        const files = [...event.dataTransfer.files];
        if (files.length && !isRunning) onAddFiles?.(files);
      }}
    >
      <header className="eve-head">
        <div className="min-w-0">
          <h2 className="eve-title">Eve</h2>
          <p className="text-xs text-muted-foreground">Nothing changes until you confirm it.</p>
        </div>
        <div className="eve-head-actions">
          {onNew && <UiButton variant="outline" size="compact" disabled={isRunning || restoring} onClick={onNew}>New conversation</UiButton>}
          <Button variant="ghost" size="icon-sm" aria-label="Close Eve" onClick={onClose}><X /></Button>
        </div>
      </header>

      <div ref={logRef} role="log" aria-label="Conversation with Eve" aria-live="polite" tabIndex={0} className="eve-log">
        {visible.length === 0 && !restoring && (
          <div className="flex flex-col gap-3">
            <p className="text-sm">Hi, I’m Eve. Ask me anything about the club, or tell me what to change.</p>
            {brief && <TodayBrief view={brief} onAsk={onSend} onRetry={onRetryBrief} />}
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
              : message.name?.startsWith(UPLOAD_PREFIX)
                ? <p key={message.id} className="eve-user">{text}<span className="eve-attached">Picture attached</span></p>
                : <p key={message.id} className="eve-user">{text}</p>;
          }
          if (!text.trim()) return null;
          return <div key={message.id} className="eve-answer"><Answer text={text} streaming={false} onSend={onSend} /></div>;
        })}
        {isRunning && shown && (
          // The text as it arrives is a draft, not the answer (narration is told from a reply only when the part completes):
          // read nowhere until the finished answer lands above, which the log announces once.
          <div className="eve-answer" aria-live="off" aria-busy="true" data-testid="eve-draft"><Answer text={shown} streaming onSend={onSend} /></div>
        )}
        {visible.length > 0 && brief && <div className="eve-new-day"><TodayBrief view={brief} onAsk={onSend} onRetry={onRetryBrief} /></div>}
        {(isRunning || catchingUp) && <Loading>{(isRunning && live.label) || "Eve is working…"}</Loading>}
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
        {pending.length > 0 && (
          <ul className="eve-pending" aria-label="Pictures to attach">
            {pending.map((p) => (
              <li key={p.key}>
                <FileRow
                  name={[p.name, kindOf(p)?.label].filter(Boolean).join(" · ")}
                  bytes={p.bytes} src={p.preview} state={p.busy ? "uploading" : p.error ? "refused" : p.upload ? "done" : "chosen"} error={p.error}
                  onRemove={() => onRemovePending?.(p.key)}
                >
                  {(p.file && !p.busy) || (p.kind && READS_PICTURE[p.kind]) ? (
                    <>
                      {p.file && !p.busy && (
                        <>
                          <p aria-hidden className="mb-1.5">What is this picture for?</p>
                          <FilterPills size="xs" label={`What is ${p.name} for?`} options={UPLOAD_KINDS} value={p.kind} onChange={(next) => next && onChooseKind?.(p.key, next)} />
                        </>
                      )}
                      {/* The one kind a model looks at is said so, where she chose it. */}
                      {p.kind && READS_PICTURE[p.kind] && <p className="eve-reads">{READS_PICTURE[p.kind]}</p>}
                    </>
                  ) : null}
                </FileRow>
              </li>
            ))}
          </ul>
        )}
        <div className="eve-compose-row">
          <FileButton round label="Attach picture" accept={PICTURE_ACCEPT} disabled={isRunning} onFiles={(files) => onAddFiles?.(files)} />
          <Textarea
            ref={inputRef}
            aria-label="Message Eve"
            placeholder={kindOf(pending.at(-1))?.ask ?? "Ask Eve…"}
            rows={1}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onPaste={(event) => {
              const data = event.clipboardData;
              const files = [...(data?.files ?? [])];
              if (!files.length && data?.items) {
                for (const item of data.items) {
                  if (item.kind !== "file") continue;
                  const file = item.getAsFile();
                  if (file) files.push(file);
                }
              }
              if (files.length) {
                event.preventDefault();
                onAddFiles?.(files);
              }
            }}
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
            : <Button type="submit" size="icon" aria-label="Send message" disabled={(!draft.trim() && !flyerAttached) || attachmentsBlock}><ArrowUp /></Button>}
        </div>
      </form>
    </div>
  );
}

export default function EveChat({ open = true, onClose }: { open?: boolean; onClose: () => void }) {
  const llm = React.useMemo(() => createEveLLM(), []);
  return (
    <div className="eve-root h-full">
      <ChatProvider llm={llm}>
        <Conversation llm={llm} open={open} onClose={onClose} />
      </ChatProvider>
    </div>
  );
}
