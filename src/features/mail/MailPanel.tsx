// /admin/mail: the club's mail from Nataša's Gmail (docs/superpowers/specs/2026-12-08-gmail-admin-mail-design.md §6).
// Newest first from the site's header cache, a search, one message opened as plain text (React escapes it; nothing is
// linkified and no remote image loads) with its attachments, and reply, archive, mark unread, all done in Gmail at once.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { cn, SelectControl } from "@/index";
import { fieldClass, linkClass, primaryButton, ring, secondaryButton } from "@/app/layout/app-classes";
import { Card, Chip, InlineError } from "@/app/layout/app-ui";
import { askConfirm } from "@/app/layout/confirm";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import {
  mailOverviewQuery, openMailQuery, useChangeMail, useConnectGmail, useDisconnectGmail, useReplyMail,
  type MailOverview, type MailSummary, type MailView,
} from "./queries";
import { CONNECT_OUTCOMES, sentWords } from "./words";

const meta = "text-[13px]/[1.5] text-app-muted";
const pad = "px-5 sm:px-7";
const errorMessage = (error: unknown) => (error as { message?: string } | null)?.message || "Something went wrong. Please try again.";
const when = (iso: string) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");
const size = (bytes: number) => (bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`);

function useConnectOutcome(): string | null {
  const [outcome, setOutcome] = React.useState<string | null>(null);
  React.useEffect(() => {
    const m = /^#gmail-([\w-]+)$/.exec(window.location.hash);
    if (!m || !CONNECT_OUTCOMES[m[1]!]) return;
    setOutcome(CONNECT_OUTCOMES[m[1]!]!);
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }, []);
  return outcome;
}

export function MailPanel() {
  const [view, setView] = React.useState<MailView>("inbox");
  const [typed, setTyped] = React.useState("");
  const [q, setQ] = React.useState("");
  const [openId, setOpenId] = React.useState<string | null>(null);
  // Unsent replies live here, by message, so opening another message or searching keeps them.
  const [drafts, setDrafts] = React.useState<Record<string, string>>({});
  useUnsavedGuard(Object.values(drafts).some((text) => text.trim() !== ""), "your reply");
  const outcome = useConnectOutcome();
  const filter = { ...(view !== "inbox" ? { view } : {}), ...(q ? { q } : {}) };
  const overview = useQuery(mailOverviewQuery(filter));
  const data = overview.data;
  const change = (next: () => void) => { setOpenId(null); next(); };
  return (
    <Card id="mail" title="Mail" subtitle={data ? `The club’s mail in ${data.account}` : "The club’s mail, from Gmail"}>
      {outcome && <p role="status" className={cn(pad, "pt-4 text-sm text-ink")}>{outcome}</p>}
      {data === undefined
        ? overview.isError
          ? <InlineError message={errorMessage(overview.error)} onRetry={() => void overview.refetch()} />
          : <p role="status" className={cn(pad, "py-4 text-sm text-app-muted")}>Loading mail…</p>
        : !data.connected
          ? <Connect overview={data} />
          : (
            <>
              <Connection overview={data} />
              <div className={cn(pad, "flex flex-wrap items-end gap-x-6 gap-y-4 py-4")}>
                <div className="flex flex-col gap-1">
                  <label htmlFor="mail-view" className={meta}>Show</label>
                  <SelectControl id="mail-view" value={view} onValueChange={(v) => change(() => setView(v as MailView))} className={fieldClass}>
                    <option value="inbox">Inbox</option>
                    <option value="archived">Archived</option>
                    <option value="all">All mail</option>
                  </SelectControl>
                </div>
                <form role="search" className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); change(() => setQ(typed.trim())); }}>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="mail-search" className={meta}>Search the club’s mail</label>
                    <input id="mail-search" type="search" value={typed} maxLength={200} onChange={(e) => setTyped(e.currentTarget.value)} autoComplete="off" className={cn(fieldClass, "max-w-80")} />
                  </div>
                  <button type="submit" className={secondaryButton}>Search</button>
                </form>
              </div>
              {overview.isError && <InlineError message={errorMessage(overview.error)} onRetry={() => void overview.refetch()} />}
              {data.messages.length === 0
                ? <p className={cn(pad, "py-4 text-[15px] text-app-muted")}>{q ? "No messages match." : view === "inbox" ? "Nothing in the inbox." : "No mail here."}</p>
                : (
                  <ul className="flex flex-col">
                    {data.messages.map((m) => (
                      <MailRow key={m.id} message={m} open={openId === m.id} onToggle={() => setOpenId(openId === m.id ? null : m.id)}
                        draft={drafts[m.id] ?? ""}
                        setDraft={(text) => setDrafts((all) => ({ ...all, [m.id]: text }))}
                        clearDraft={(sent) => setDrafts((all) => (all[m.id] === sent ? { ...all, [m.id]: "" } : all))} />
                    ))}
                  </ul>
                )}
              {data.more && <p className={cn(pad, "border-t border-app-rule py-4 text-sm text-app-muted")}>Older mail is in Gmail: search to find it here.</p>}
            </>
          )}
    </Card>
  );
}

function Connect({ overview }: { overview: MailOverview }) {
  const connect = useConnectGmail();
  return (
    <div className={cn(pad, "flex flex-col gap-3 py-4 text-[15px] text-ink")}>
      <p>{overview.error === "disconnected"
        ? `Gmail is disconnected (the permission was removed, or the Google password changed). Connect ${overview.account} again to see the club’s mail here.`
        : `Connect ${overview.account} to see the club’s mail here. Only mail to or from the club’s addresses ever reaches this site.`}</p>
      <p className="twc-hint">Google asks the account’s owner to sign in and allow it; it says the app isn’t verified (it is the club’s own). Choose Advanced, then continue.</p>
      {connect.isError && <p role="alert" className="text-sm text-danger">{errorMessage(connect.error)}</p>}
      <div><button type="button" className={primaryButton} disabled={connect.isPending} onClick={() => connect.mutate()}>{connect.isPending ? "Opening Google…" : "Connect Gmail"}</button></div>
    </div>
  );
}

function Connection({ overview }: { overview: MailOverview }) {
  const disconnect = useDisconnectGmail();
  return (
    <div className={cn(pad, "flex flex-wrap items-center gap-x-4 gap-y-2 pt-4", meta)}>
      <span role="status">{overview.fetching
        ? overview.fetching.total === null
          ? "Fetching the club’s mail from Gmail…"
          : `Fetching the club’s mail from Gmail: ${overview.fetching.done} of ${overview.fetching.total} so far. Gmail lets the site read a few a second; the rest appear as they arrive.`
        : overview.syncedAt ? `In step with Gmail as of ${when(overview.syncedAt)}` : "Reading the club’s mail from Gmail…"}</span>
      {overview.error && <span role="status" className="text-danger">The last look at Gmail failed; it tries again every minute.</span>}
      <button type="button" className={cn(linkClass, ring)} disabled={disconnect.isPending} onClick={() => {
        void askConfirm("Disconnect Gmail? The site stops reading the club’s mail and forgets what it kept. Gmail itself keeps everything.", "Disconnect", true)
          .then((yes) => { if (yes) disconnect.mutate(); });
      }}>Disconnect Gmail</button>
      {disconnect.isError && <span role="alert" className="text-danger">{errorMessage(disconnect.error)}</span>}
    </div>
  );
}

/** A reply's unsent text, kept by the panel; `clearDraft` empties it after a send unless it has changed since. */
type Draft = { draft: string; setDraft: (text: string) => void; clearDraft: (sent: string) => void };

function MailRow({ message: m, open, onToggle, ...draft }: { message: MailSummary; open: boolean; onToggle: () => void } & Draft) {
  const who = m.sent ? `To ${m.to}` : m.from;
  return (
    <li className={cn(pad, "flex flex-col gap-3 border-t border-app-rule py-4")}>
      <button type="button" aria-expanded={open} onClick={onToggle} className={cn("flex flex-col items-start gap-0.5 rounded-sm text-left", ring)}>
        <span className="flex flex-wrap items-center gap-2">
          <span className={cn("text-base break-all text-ink", m.unread ? "font-semibold" : "font-normal")}>{m.subject}</span>
          {m.unread && <Chip tone="pending">Unread</Chip>}
          {m.sent && <Chip tone="muted">Sent</Chip>}
          {m.attachments && <Chip tone="muted">Attachment</Chip>}
        </span>
        <span className={cn(meta, "break-all")}>{who} · {when(m.at)}</span>
      </button>
      {open && <MailMessage id={m.id} {...draft} />}
    </li>
  );
}

function MailMessage({ id, ...draft }: { id: string } & Draft) {
  const detail = useQuery(openMailQuery(id));
  const act = useChangeMail();
  if (detail.data === undefined) {
    return detail.isError
      ? <InlineError message={errorMessage(detail.error)} onRetry={() => void detail.refetch()} />
      : <p role="status" className="text-sm text-app-muted">Opening the message…</p>;
  }
  const d = detail.data;
  return (
    <div className="flex flex-col gap-3">
      <dl className={cn(meta, "grid grid-cols-[auto_1fr] gap-x-3 break-all")}>
        <dt>From</dt><dd>{d.from}</dd>
        <dt>To</dt><dd>{d.to}</dd>
        {d.cc && <><dt>Cc</dt><dd>{d.cc}</dd></>}
        {!d.sent && d.replyTo && !d.from.toLowerCase().includes(d.replyTo) && <><dt>Reply-To</dt><dd>{d.replyTo}</dd></>}
        <dt>Date</dt><dd>{when(d.at)}</dd>
      </dl>
      {d.text === null
        ? <p className="text-sm text-app-muted">This message has no text to show. Open it in Gmail to read it.</p>
        : <div className="max-h-120 overflow-auto rounded-md bg-app-sunken px-3.5 py-3.5 text-sm break-words whitespace-pre-wrap text-ink">{d.text}</div>}
      {d.files.length > 0 && (
        <ul aria-label="Attachments" className="flex flex-col gap-1 text-sm">
          {d.files.map((f) => (
            <li key={f.part}><a href={`/api/gmail/attachment/${encodeURIComponent(id)}/${encodeURIComponent(f.part)}`} download className={linkClass}>{f.name}</a> <span className={meta}>({size(f.size)})</span></li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={secondaryButton} disabled={act.isPending} onClick={() => act.mutate({ id, action: d.inbox ? "archive" : "inbox" })}>{d.inbox ? "Archive" : "Move to inbox"}</button>
        <button type="button" className={secondaryButton} disabled={act.isPending} onClick={() => act.mutate({ id, action: "unread" })}>Mark unread</button>
        <a href={d.link} target="_blank" rel="noopener noreferrer" className={linkClass}>Open in Gmail</a>
      </div>
      {act.isError && <p role="alert" className="text-sm text-danger">{errorMessage(act.error)}</p>}
      {d.replyTo && <ReplyForm id={id} to={d.replyTo} {...draft} />}
    </div>
  );
}

function ReplyForm({ id, to, draft: text, setDraft: setText, clearDraft }: { id: string; to: string } & Draft) {
  const reply = useReplyMail();
  const fieldId = `mail-reply-${id}`;
  return (
    <form className="flex flex-col gap-2" onSubmit={(e) => {
      e.preventDefault();
      // The send's own promise, not a per-call callback: the list's refresh can take this message away (and this
      // form with it) before the send settles, and the sent words must not wait there to be sent again.
      reply.mutateAsync({ id, text }).then(() => clearDraft(text), () => undefined);
    }}>
      <label htmlFor={fieldId} className="text-sm font-medium text-ink">Reply to {to}</label>
      <textarea id={fieldId} value={text} rows={6} maxLength={10_000} onChange={(e) => setText(e.currentTarget.value)} className={cn(fieldClass, "min-h-32")} />
      <p className="twc-hint">It goes out as the club, in the same conversation, and lands in Gmail’s Sent.</p>
      {reply.isError && <p role="alert" className="text-sm text-danger">{errorMessage(reply.error)}</p>}
      {reply.data && !text && <p role="status" className="text-sm text-app-muted">{sentWords(reply.data)}</p>}
      <div><button type="submit" className={primaryButton} disabled={reply.isPending || !text.trim()}>{reply.isPending ? "Sending…" : "Send reply"}</button></div>
    </form>
  );
}
