// Admin Mail's reading pane: one conversation's club messages from Gmail, oldest first, the earlier ones folded; its
// actions (each on the whole conversation), and a reply docked under it. Text only: React escapes it, nothing is
// linkified, no HTML is rendered and no remote image loads.
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "@/index";
import { askConfirm } from "@/app/layout/confirm";
import {
  Avatar, Button, DisclosureMark, Field, FormAlert, Icon, IconButton, LoadError, Loading, Menu, MenuItem, MenuPanel, MenuTrigger, TextAnchor, TextButton,
  Textarea, Toggle, type IconName,
} from "@/ui";
import { postedAgo, postedAt } from "@/features/feed/format";
import { mailThreadQuery, useChangeMail, useReplyMail, type MailAction, type MailDetail, type MailSummary } from "./queries";
import { errorWords, sentWords } from "./words";
import { namesLine, person } from "./people";
import { useNarrow } from "./narrow";
import { senderName } from "./senders";
import { ClubMark } from "./ClubMark";
import type { Source } from "./drafts";

/** A reply's unsent text, kept by the panel; `clearDraft` empties it after a send unless it has changed since. */
export type Draft = { draft: string; setDraft: (text: string) => void; clearDraft: (sent: string) => void };

const size = (bytes: number) => (bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`);

export function MailReader({ id, row, draftFor, pendingDraft, onPendingDraft, onForward, onClose }: {
  id: string; row: MailSummary | undefined; draftFor: (key: string) => Draft;
  pendingDraft?: { id: string; text: string } | null; onPendingDraft?: () => void;
  onForward: (subject: string, messages: Source[]) => void; onClose: () => void;
}) {
  const qc = useQueryClient();
  const thread = useQuery(mailThreadQuery(id));
  const wasUnread = React.useRef(!!row?.unread);
  const seeded = React.useRef(false);
  React.useEffect(() => {
    // Opening it marked it read in Gmail: the lists and counts are asked again so the row turns read.
    if (thread.data && wasUnread.current) {
      wasUnread.current = false;
      void qc.invalidateQueries({ queryKey: ["admin", "mail"], predicate: (q) => q.queryKey[2] !== "open" });
    }
  }, [thread.data, qc]);
  React.useEffect(() => {
    // A reply handed over from Eve's card fills this conversation's composer once its thread is known.
    if (seeded.current || !thread.data || !pendingDraft || pendingDraft.id !== id) return;
    seeded.current = true;
    const draft = draftFor(thread.data.threadId);
    const take = () => { draft.setDraft(pendingDraft.text); onPendingDraft?.(); };
    // Words she is already writing here are never replaced without asking.
    if (!draft.draft.trim() || draft.draft === pendingDraft.text) take();
    else void askConfirm("Replace the reply you’re writing with Eve’s?", "Replace", true, "Keep mine").then((yes) => (yes ? take() : onPendingDraft?.()));
  }, [thread.data, id, pendingDraft, draftFor, onPendingDraft]);
  if (thread.data === undefined) {
    return thread.isError
      ? <LoadError message={errorWords(thread.error)} error={thread.error} onRetry={() => thread.refetch()} className="m-4" />
      : <Loading className="px-5 py-6">Opening the conversation…</Loading>;
  }
  return <Conversation key={thread.data.threadId} id={id} messages={thread.data.messages} subject={thread.data.subject} link={thread.data.link}
    draft={draftFor(thread.data.threadId)} onForward={onForward} onClose={onClose} />;
}

function Conversation({ id, messages, subject, link, draft, onForward, onClose }: {
  id: string; messages: MailDetail[]; subject: string; link: string; draft: Draft;
  onForward: (subject: string, messages: Source[]) => void; onClose: () => void;
}) {
  const latest = messages.at(-1)!;
  const earlier = messages.slice(0, -1);
  const [unfolded, setUnfolded] = React.useState(false);
  const [all, setAll] = React.useState(false);
  const box = React.useRef<HTMLTextAreaElement>(null);
  const act = useChangeMail();
  const narrow = useNarrow();
  const place = latest.trash ? "trash" : latest.spam ? "spam" : "mail";
  const inbox = messages.some((m) => m.inbox);
  const starred = messages.some((m) => m.starred);
  const canReply = place === "mail" && !!latest.replyTo;
  const canAll = canReply && latest.replyAllCc.length > 0;
  const run = (action: MailAction, then?: () => void) => act.mutate({ id, action, thread: true }, { onSuccess: then });
  // While one change is on its way the bar waits: the pressed button turns, the rest wait with it, and none loses the focus.
  const working = act.isPending ? act.variables?.action : undefined;
  const bar = (action: MailAction) => ({ busy: working === action, waiting: act.isPending, onClick: () => run(action) });
  const replyWith = (everyone: boolean) => { setAll(everyone); box.current?.focus(); };
  const head = person(latest.from);
  const toThem = latest.sent && !latest.inbox;
  return (
    <article aria-label={subject} className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-0.5 border-b border-air-rule px-3 py-1.5 max-lg:-mx-3.5 max-lg:flex-nowrap max-lg:gap-0 max-lg:border-0 max-lg:px-0">
        {place === "mail" && (
          inbox
            ? <ActionButton icon="archive" label="Archive" {...bar("archive")} />
            : <ActionButton icon="inbox" label="Move to inbox" {...bar("inbox")} />
        )}
        {place === "trash"
          ? <ActionButton icon="undo" label="Restore" {...bar("untrash")} />
          : <ActionButton icon="trash" label="Trash" {...bar("trash")} />}
        {place === "mail" && (
          <ActionButton icon="star" label={starred ? "Unstar" : "Star"} pressed={starred} {...bar(starred ? "unstar" : "star")} />
        )}
        {!narrow && <ActionButton icon="mail" label="Mark unread" {...bar("unread")} onClick={() => run("unread", onClose)} />}
        <span aria-hidden className="mx-1 h-6 w-px bg-air-rule max-lg:hidden" />
        {canReply && <ActionButton icon="reply" label="Reply" onClick={() => replyWith(false)} />}
        {canAll && <ActionButton icon="reply-all" label="Reply all" onClick={() => replyWith(true)} />}
        {place === "mail" && <ActionButton icon="forward" label="Forward" onClick={() => onForward(subject, messages.map(({ id: m, from, at, replyFrom }) => ({ id: m, from, at, sendsAs: replyFrom })))} />}
        <Menu>
          <MenuTrigger render={<IconButton label="More" look="plain" className="ml-auto"><Icon name="ellipsis" className="size-4.5" /></IconButton>} />
          <MenuPanel>
            {narrow && <MenuItem value="unread" icon="mail" onSelect={() => run("unread", onClose)}>Mark unread</MenuItem>}
            {place === "spam"
              ? <MenuItem value="notspam" icon="inbox" onSelect={() => run("notspam")}>Not spam</MenuItem>
              : place === "mail" && <MenuItem value="spam" icon="octagon-alert" onSelect={() => run("spam")}>Report spam</MenuItem>}
            <MenuItem value="gmail" icon="external-link" render={<a href={link} target="_blank" rel="noopener noreferrer" />}>Open in Gmail</MenuItem>
          </MenuPanel>
        </Menu>
      </div>
      {act.isError && <FormAlert className="border-b border-air-rule px-5 py-2.5 max-lg:px-0">{errorWords(act.error)}</FormAlert>}
      <header className="flex items-start gap-3 border-b border-air-rule px-5 py-4 max-lg:border-t max-lg:px-0">
        <Avatar size="md" name={toThem ? person(latest.to).name : head.name} className="max-md:hidden" />
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-[24px]/[1.15] wrap-break-word text-ink">{subject}</h2>
          {toThem
            ? <p className="mt-1.5 text-sm font-semibold wrap-break-word text-ink"><span className="font-normal text-app-muted">To: </span>{namesLine(latest.to)}</p>
            : (
              <p className="mt-1.5 text-sm font-semibold wrap-break-word text-ink">
                {head.name}{head.address !== head.name && <span className="block text-[13px] font-normal wrap-anywhere text-app-muted">{head.address}</span>}
              </p>
            )}
          {!latest.sent && latest.replyTo && latest.replyTo.toLowerCase() !== head.address.toLowerCase() && (
            <p className="text-[13px] wrap-anywhere text-app-muted">Reply-To: {latest.replyTo}</p>
          )}
          <p className="mt-0.5 text-[13px] text-app-muted"><time dateTime={latest.at}>{latest.at ? postedAt(latest.at) : ""}</time></p>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-4 px-5 py-4 max-lg:px-0 lg:overflow-y-auto">
        {earlier.length > 0 && (
          <TextButton look="quiet" aria-expanded={unfolded} onClick={() => setUnfolded((open) => !open)}
            className="inline-flex min-h-11 items-center gap-2 self-start text-sm font-semibold lg:min-h-8">
            <DisclosureMark />
            {earlier.length} earlier {earlier.length === 1 ? "message" : "messages"}
          </TextButton>
        )}
        {unfolded && earlier.map((m) => <Message key={m.id} message={m} boxed />)}
        <Message message={latest} />
      </div>
      {canReply && <ReplyBox latest={latest} all={canAll && all} setAll={canAll ? setAll : undefined} box={box} {...draft} />}
    </article>
  );
}

/** One of the bar's actions. `waiting`: another one's change is on its way; `busy`: this one's. */
function ActionButton({ icon, label, pressed, busy, waiting, onClick }: { icon: IconName; label: string; pressed?: boolean; busy?: boolean; waiting?: boolean; onClick: () => void }) {
  return (
    <IconButton label={label} look="plain" aria-pressed={pressed} busy={busy} aria-disabled={waiting || undefined} onClick={waiting ? undefined : onClick}>
      <Icon name={icon} className={cn("size-4.5", pressed && "fill-current")} />
    </IconButton>
  );
}

function Message({ message: m, boxed }: { message: MailDetail; boxed?: boolean }) {
  const from = person(m.from);
  return (
    <section aria-label={`${from.name}, ${m.at ? postedAt(m.at) : ""}`} className={cn("flex flex-col gap-3", boxed && "border border-air-line bg-air-sky p-4")}>
      <div className="flex items-start gap-3">
        <Avatar size="md" name={from.name} />
        <div className="min-w-0 flex-1">
          <p className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate text-sm font-semibold text-ink">{from.name}</span>
            <time dateTime={m.at} title={m.at ? postedAt(m.at) : undefined} className="shrink-0 text-xs text-app-muted">{m.at ? postedAgo(m.at) : ""}</time>
          </p>
          {from.address !== from.name && <p className="text-xs break-all text-app-muted">{from.address}</p>}
          {m.cc && <p className="text-xs wrap-anywhere text-app-muted">Cc: {m.cc}</p>}
          {m.club && <ClubAddress address={m.club} sent={m.sent && !m.inbox} />}
        </div>
      </div>
      {m.text === null
        ? <p className="text-sm text-app-muted">This message has no text to show. Open it in Gmail to read it.</p>
        : <div className="text-sm/[1.6] break-words whitespace-pre-wrap text-ink">{m.text}</div>}
      {m.files.length > 0 && !m.spam && (
        <ul aria-label="Attachments" className="flex flex-wrap gap-2">
          {m.files.map((f) => (
            <li key={f.part} className="inline-flex items-center gap-1.5 border border-air-line px-3 py-1.5 text-sm">
              <Icon name="paperclip" className="size-3.5 text-app-muted" />
              <TextAnchor href={`/api/gmail/attachment/${encodeURIComponent(m.id)}/${encodeURIComponent(f.part)}`} download className="text-sm">{f.name}</TextAnchor>
              <span className="text-xs whitespace-nowrap text-app-muted">({size(f.size)})</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Which of the club's addresses a message came to, or went out from when the club sent it. */
function ClubAddress({ address, sent }: { address: string; sent: boolean }) {
  return (
    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-app-muted">
      {sent ? "Sent from" : "Came to"}
      <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-air-tint py-0.5 pr-2 pl-0.5 font-semibold text-ink">
        <ClubMark address={address} className="size-4" /><span className="min-w-0">{address.split("@")[0]}@<wbr />{address.split("@").slice(1).join("@")}</span>
      </span>
    </p>
  );
}

function ReplyBox({ latest, all, setAll, box, draft: text, setDraft: setText, clearDraft }: {
  latest: MailDetail; all: boolean; setAll?: (all: boolean) => void; box: React.RefObject<HTMLTextAreaElement | null>;
} & Draft) {
  const reply = useReplyMail();
  const fieldId = `mail-reply-${latest.id}`;
  const sent = !!reply.data && !text && !reply.isPending;
  return (
    <form className="flex shrink-0 flex-col gap-2 border-t border-air-rule bg-air-paper px-4 py-3" onSubmit={(e) => {
      e.preventDefault();
      // The send's own promise, not a per-call callback: the list's refresh can take this conversation away (and this
      // form with it) before the send settles, and the sent words must not wait there to be sent again.
      reply.mutateAsync({ id: latest.id, text, all }).then(() => clearDraft(text), () => undefined);
    }}>
      <Field id={fieldId} label={
        <span className="font-sans text-[13px] font-normal tracking-normal normal-case wrap-anywhere text-app-muted">
          Reply to <span className="font-semibold text-ink">{latest.replyTo}</span> from <span className="inline-block max-w-full font-semibold text-ink"><ClubMark address={latest.replyFrom} className="inline size-4 align-[-3px]" /> {latest.replyFrom}</span>
        </span>
      }>
        {(control) => (
          <>
            {all && <p id={`${fieldId}-cc`} className="-mt-1 text-[13px] wrap-anywhere text-app-muted">Cc: <span className="text-ink">{latest.replyAllCc.join(", ")}</span></p>}
            <Textarea ref={box} {...control} aria-describedby={all ? `${fieldId}-cc` : undefined} value={text} rows={3} maxLength={10_000}
              onChange={(e) => setText(e.currentTarget.value)} placeholder="Write your reply…" className="max-h-48 min-h-20 resize-y" />
          </>
        )}
      </Field>
      {reply.isError && <FormAlert>{errorWords(reply.error)}</FormAlert>}
      {sent && <p role="status" className="text-sm text-app-muted">{sentWords(reply.data)}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {setAll
          ? <Toggle compact label="Reply all" checked={all} onCheckedChange={setAll} className="min-h-11 lg:min-h-0" />
          : <span className="twc-hint">It goes out as “{senderName(latest.replyFrom)}”, in the same conversation, and lands in Gmail’s Sent.</span>}
        <Button type="submit" size="compact" busy={reply.isPending} busyLabel="Sending…" done={sent} disabled={!text.trim() && !reply.isPending}>
          {!sent && <Icon name="send" className="size-4" />}{sent ? "Sent" : "Send"}
        </Button>
      </div>
    </form>
  );
}
