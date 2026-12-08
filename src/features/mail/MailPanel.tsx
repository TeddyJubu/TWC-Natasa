// /admin/mail: the club's mailboxes in Mailflare (docs/superpowers/specs/2026-12-08-mailflare-design.md §4). One
// mailbox at a time, its newest messages, one opened as plain text (React escapes it; nothing is linkified and no
// remote image loads), a reply, and a link to the message in Mailflare for everything else.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { cn, SelectControl } from "@/index";
import { fieldClass, linkClass, primaryButton, ring, secondaryButton } from "@/app/layout/app-classes";
import { Card, Chip, InlineError } from "@/app/layout/app-ui";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { mailOverviewQuery, openMailQuery, useReplyMail, type MailSummary } from "./queries";
import type { MailFilter } from "./mail.server";

const meta = "text-[13px]/[1.5] text-app-muted";
const pad = "px-5 sm:px-7";
const errorMessage = (error: unknown) => (error as { message?: string } | null)?.message || "Something went wrong. Please try again.";
const when = (iso: string) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");

export function MailPanel() {
  const [mailbox, setMailbox] = React.useState("");
  const [typed, setTyped] = React.useState("");
  const [q, setQ] = React.useState("");
  const [spam, setSpam] = React.useState(false);
  const [openId, setOpenId] = React.useState<string | null>(null);
  // Unsent replies live here, by mailbox and message, so opening another message or searching keeps them.
  const [drafts, setDrafts] = React.useState<Record<string, string>>({});
  useUnsavedGuard(Object.values(drafts).some((text) => text.trim() !== ""), "your reply");
  const filter: MailFilter = { ...(mailbox ? { mailbox } : {}), ...(q ? { q } : {}), ...(spam ? { spam } : {}) };
  const overview = useQuery(mailOverviewQuery(filter));
  const data = overview.data;
  const shown = data?.mailbox ?? mailbox;
  const change = (next: () => void) => { setOpenId(null); next(); };
  return (
    <Card id="mail" title="Club mail" subtitle={data ? `${data.mailbox} · the newest ${data.messages.length}` : "The club’s mailboxes, kept in Mailflare"}>
      <div className={cn(pad, "flex flex-wrap items-end gap-x-6 gap-y-4 py-4")}>
        {data && data.mailboxes.length > 1 && (
          <div className="flex flex-col gap-1">
            <label htmlFor="mail-mailbox" className={meta}>Mailbox</label>
            <SelectControl id="mail-mailbox" value={shown} onValueChange={(v) => change(() => setMailbox(v))} className={fieldClass}>
              {data.mailboxes.map((m) => <option key={m} value={m}>{m}</option>)}
            </SelectControl>
          </div>
        )}
        <form role="search" className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); change(() => setQ(typed.trim())); }}>
          <div className="flex flex-col gap-1">
            <label htmlFor="mail-search" className={meta}>Search this mailbox</label>
            <input id="mail-search" type="search" value={typed} maxLength={200} onChange={(e) => setTyped(e.currentTarget.value)} autoComplete="off" className={cn(fieldClass, "max-w-80")} />
          </div>
          <button type="submit" className={secondaryButton}>Search</button>
        </form>
        <label className="flex min-h-11 items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={spam} onChange={(e) => { const on = e.currentTarget.checked; change(() => setSpam(on)); }} />
          Show spam
        </label>
      </div>
      {data === undefined
        ? overview.isError
          ? <InlineError message={errorMessage(overview.error)} onRetry={() => void overview.refetch()} />
          : <p role="status" className={cn(pad, "py-4 text-sm text-app-muted")}>Loading mail…</p>
        : (
          <>
            {overview.isError && <InlineError message={errorMessage(overview.error)} onRetry={() => void overview.refetch()} />}
            {data.messages.length === 0
              ? !data.more && <p className={cn(pad, "py-4 text-[15px] text-app-muted")}>{q ? "No messages match." : "No mail here yet."}</p>
              : (
                <ul className="flex flex-col">
                  {data.messages.map((m) => (
                    <MailRow key={m.id} message={m} open={openId === m.id} filter={{ ...filter, mailbox: data.mailbox }}
                      onToggle={() => setOpenId(openId === m.id ? null : m.id)}
                      draft={drafts[`${data.mailbox} ${m.id}`] ?? ""}
                      setDraft={(text) => setDrafts((all) => ({ ...all, [`${data.mailbox} ${m.id}`]: text }))}
                      clearDraft={(sent) => setDrafts((all) => {
                        const key = `${data.mailbox} ${m.id}`;
                        return all[key] === sent ? { ...all, [key]: "" } : all;
                      })} />
                  ))}
                </ul>
              )}
            {data.more && <p className={cn(pad, "border-t border-app-rule py-4 text-sm text-app-muted")}>Older mail is only in Mailflare from here: search this mailbox to find it.</p>}
          </>
        )}
    </Card>
  );
}

/** A reply's unsent text, kept by the panel; `clearDraft` empties it after a send unless it has changed since. */
type Draft = { draft: string; setDraft: (text: string) => void; clearDraft: (sent: string) => void };

function MailRow({ message: m, open, filter, onToggle, ...draft }: { message: MailSummary; open: boolean; filter: MailFilter; onToggle: () => void } & Draft) {
  const who = m.direction === "outbound" ? `To ${m.to}` : m.from;
  return (
    <li className={cn(pad, "flex flex-col gap-3 border-t border-app-rule py-4")}>
      <button type="button" aria-expanded={open} onClick={onToggle} className={cn("flex flex-col items-start gap-0.5 rounded-sm text-left", ring)}>
        <span className="flex flex-wrap items-center gap-2">
          <span className={cn("text-base break-all text-ink", m.read ? "font-normal" : "font-semibold")}>{m.subject}</span>
          {!m.read && <Chip tone="pending">Unread</Chip>}
          {m.direction === "outbound" && <Chip tone="muted">Sent</Chip>}
          {m.failed && <Chip tone="no">Not sent</Chip>}
          {m.spam && <Chip tone="no">Spam</Chip>}
        </span>
        <span className={cn(meta, "break-all")}>{who} · {when(m.at)}</span>
        {!open && m.snippet && <span className="line-clamp-2 text-sm break-words text-app-muted">{m.snippet}</span>}
      </button>
      {open && <MailMessage id={m.id} filter={filter} {...draft} />}
    </li>
  );
}

function MailMessage({ id, filter, ...draft }: { id: string; filter: MailFilter } & Draft) {
  const detail = useQuery(openMailQuery({ ...filter, id }));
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
        {d.direction === "inbound" && d.replyTo !== d.from && <><dt>Reply-To</dt><dd>{d.replyTo}</dd></>}
        <dt>Date</dt><dd>{when(d.at)}</dd>
      </dl>
      {d.text === null
        ? <p className="text-sm text-app-muted">This message has no plain-text version. Open it in Mailflare to read it.</p>
        : <div className="max-h-120 overflow-auto rounded-md bg-app-sunken px-3.5 py-3.5 text-sm break-words whitespace-pre-wrap text-ink">{d.text}</div>}
      <p><a href={d.link} target="_blank" rel="noopener noreferrer" className={linkClass}>Open in Mailflare</a></p>
      <ReplyForm id={id} filter={filter} to={d.replyTo} {...draft} />
    </div>
  );
}

function ReplyForm({ id, filter, to, draft: text, setDraft: setText, clearDraft }: { id: string; filter: MailFilter; to: string } & Draft) {
  const reply = useReplyMail();
  const fieldId = `mail-reply-${id}`;
  return (
    <form className="flex flex-col gap-2" onSubmit={(e) => {
      e.preventDefault();
      // The send's own promise, not a per-call callback: the list's refresh can take this message away (and this
      // form with it) before the send settles, and the sent words must not wait there to be sent again.
      reply.mutateAsync({ ...filter, id, text }).then(() => clearDraft(text), () => undefined);
    }}>
      <label htmlFor={fieldId} className="text-sm font-medium text-ink">Reply to {to}</label>
      <textarea id={fieldId} value={text} rows={6} maxLength={10_000} onChange={(e) => setText(e.currentTarget.value)} className={cn(fieldClass, "min-h-32")} />
      {reply.isError && <p role="alert" className="text-sm text-danger">{errorMessage(reply.error)}</p>}
      {reply.isSuccess && !text && <p role="status" className="text-sm text-app-muted">Sent from {filter.mailbox}.</p>}
      <div><button type="submit" className={primaryButton} disabled={reply.isPending || !text.trim()}>{reply.isPending ? "Sending…" : "Send reply"}</button></div>
    </form>
  );
}
