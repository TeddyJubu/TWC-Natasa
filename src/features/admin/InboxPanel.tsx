// /admin/inbox: contact messages, partnership inquiries and event requests, to archive once answered or delete for good.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { askConfirm } from "@/app/layout/confirm";
import { Card, MailTo } from "@/app/layout/app-ui";
import { cn } from "@/index";
import { Button, Disclosure, FilterPills, QueryGate } from "@/ui";
import { InboxReply } from "@/features/mail/InboxReply";
import { inboxText } from "@/features/contact/inbox-kinds";
import { interestOf } from "@/features/contact/schema";
import { adminInboxQuery, type InboxMessage } from "./queries";
import { useArchiveMessage, useRemoveMessage } from "./mutations";
import { useMailOn } from "./waiting";
import { formatDate, humanizeKey, matchesSearch } from "./format";
import { Empty, Item, MutationError } from "./kit";
import { meta, pad, part, shownOf } from "./kit-shared";

type View = "new" | "archived";

export function InboxPanel({ query = "" }: { query?: string }) {
  const inbox = useQuery(adminInboxQuery);
  const [status, setStatus] = React.useState<View>("new");
  const loaded = inbox.data ?? [];
  const inView = loaded.filter((m) => m.status === status);
  const list = inView.filter((m) => matchesSearch(query, [m.name, m.email, m.business]));
  const waiting = loaded.filter((m) => m.status === "new").length;
  const archived = loaded.filter((m) => m.status === "archived").length;
  const subtitle = inbox.data
    ? `${shownOf(list.length, inView.length)}${status === "new" ? `${waiting} waiting` : `${archived} archived`} · messages, partnership inquiries and event requests`
    : "Messages, partnership inquiries and event requests";
  return (
    <Card id="inbox" title="Inbox" subtitle={subtitle}>
      <QueryGate query={inbox} what="messages" rows={4}>
        {/* Inbox triage (CRM-063): Needs attention = status new; Archived lists what archive already wrote. No Spam view. */}
        <div className={cn(pad, "py-4")}>
          <FilterPills label="View" size="sm" value={status} onChange={setStatus}
            options={[{ value: "new", label: "Needs attention", count: waiting }, { value: "archived", label: "Archived", count: archived }]} />
        </div>
        {list.length === 0
          ? <Empty>{inView.length ? "No messages match." : status === "new" ? "Nothing waiting." : "Nothing archived."}</Empty>
          : list.map((m) => <InboxRow key={m.id} message={m} />)}
      </QueryGate>
    </Card>
  );
}

export function InboxRow({ message: m }: { message: InboxMessage }) {
  const archive = useArchiveMessage();
  const remove = useRemoveMessage();
  const mailOn = useMailOn();
  const about = m.kind === "contact" ? m.topic
    : m.kind === "partnership" ? [`Partnership: ${interestOf(m.message) ?? humanizeKey(m.collaboration_type ?? "other")}`, m.business].filter(Boolean).join(" · ")
    : [m.kind === "event_host" ? `Would host: ${m.event_type}` : `Event idea: ${m.event_type}`, m.business, m.constellation].filter(Boolean).join(" · ");
  const busy = archive.isPending || remove.isPending;
  return (
    <Item
      headingId={`message-${m.id}`} title={m.name} status={m.kind}
      details={<p className={cn(meta, "break-words")}>
        <MailTo email={m.email} /> · {about} · <span className="whitespace-nowrap">Received {formatDate(m.created_at)}</span>
        {m.replied_at && <> · Replied {formatDate(m.replied_at)}{m.replied_by ? ` by ${m.replied_by}` : ""}</>}
      </p>}
    >
      <Disclosure label="Message">
        <p className={cn(part, "text-sm break-words whitespace-pre-line text-ink")}>{inboxText(m)}</p>
      </Disclosure>
      {mailOn && (
        <Disclosure label="Reply by email">
          <InboxReply id={m.id} name={m.name} email={m.email} />
        </Disclosure>
      )}
      <MutationError mutation={archive} />
      <MutationError mutation={remove} />
      <div className="flex flex-wrap gap-2">
        {m.status === "new" && (
          <Button variant="outline" size="compact" aria-label={`Archive the message from ${m.name}`} busy={archive.isPending} disabled={remove.isPending}
            onClick={() => archive.mutate(m.id)}>
            Archive
          </Button>
        )}
        <Button variant="danger" size="compact" aria-label={`Delete the message from ${m.name}`} busy={remove.isPending} disabled={busy && !remove.isPending}
          onClick={() => void askConfirm(`Delete the message from ${m.name} for good? It can’t be restored.`, "Delete message", true)
            .then((yes) => { if (yes) remove.mutate(m.id); })}>
          Delete
        </Button>
      </div>
    </Item>
  );
}
