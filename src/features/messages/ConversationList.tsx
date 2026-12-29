// Her conversations: each with the other member's photo, name and constellation, the last line, how long ago and a mark
// when something is unread, and a search over names. Words are drawn as text.
import * as React from "react";
import { Avatar, Button, Empty, Heading, Icon, QueryGate, SearchField } from "@/ui";
import { lastLine, postedAgo } from "./messages-format.ts";
import { useConversations, useController, useStore, useTick } from "./use-messages.ts";
import type { Conversation } from "./wire.ts";

export function ConversationList({ open, onPick, onNew }: { open?: string; onPick: (id: string) => void; onNew: () => void }) {
  const c = useController();
  const list = useConversations();
  const people = useStore(c.people);
  const [words, setWords] = React.useState("");
  useTick();
  const q = words.trim().toLowerCase();
  const shown = (data: Conversation[]) => (q ? data.filter((x) => (people[x.with]?.name ?? "").toLowerCase().includes(q)) : data);
  return (
    <div className="msg-list-wrap">
      <div className="msg-side-h">
        <Heading level={2} size="sm">Conversations</Heading>
        <Button size="compact" onClick={onNew}><Icon name="square-pen" className="size-4" />New message</Button>
      </div>
      <SearchField value={words} onValue={setWords} aria-label="Search your conversations by name" placeholder="Search by name" compact />
      <QueryGate query={list} what="your conversations" rows={4}>
        {(data) => {
          const rows = shown(data);
          if (data.length === 0) {
            return (
              <Empty icon="message-circle" title="No conversations yet" action={<Button size="compact" onClick={onNew}>Write to a member</Button>}>
                Choose a member and say hello. Only the two of you will see what you write.
              </Empty>
            );
          }
          if (rows.length === 0) return <p className="msg-none" role="status">No one called “{words.trim()}” in your conversations.</p>;
          return (
            <ul className="msg-list" aria-label="Conversations">
              {rows.map((x) => <Row key={x.id} conversation={x} active={x.id === open} onPick={onPick} />)}
            </ul>
          );
        }}
      </QueryGate>
    </div>
  );
}

function Row({ conversation: x, active, onPick }: { conversation: Conversation; active: boolean; onPick: (id: string) => void }) {
  const c = useController();
  const person = useStore(c.people)[x.with];
  const when = x.last?.createdAt ?? x.updatedAt;
  const line = lastLine(x.last, c.me());
  return (
    <li>
      {/* eslint-disable-next-line no-restricted-syntax -- a conversation's row is a purpose-built control: photo, name, last line and mark in one press target */}
      <button type="button" className="msg-row" data-id={x.id} data-unread={x.unread > 0 || undefined} aria-current={active ? "true" : undefined} onClick={() => onPick(x.id)}>
        <Avatar name={person?.name ?? ""} src={person?.image} size="xl" />
        <span className="msg-row-main">
          <span className="msg-row-top">
            {person ? <span className="msg-row-name">{person.name}</span> : <span className="msg-skel" aria-hidden />}
            <time className="msg-row-ago" dateTime={when}>{postedAgo(when)}</time>
          </span>
          {person?.area && <span className="msg-row-area">{person.area}</span>}
          <span className="msg-row-last" data-gone={x.last?.deleted || undefined}>{line || <i>No messages yet</i>}</span>
        </span>
        {x.unread > 0 && <span className="msg-badge" aria-hidden>{x.unread > 99 ? "99+" : x.unread}</span>}
        {x.unread > 0 && <span className="sr-only">{x.unread === 1 ? "1 unread message" : `${x.unread} unread messages`}</span>}
      </button>
    </li>
  );
}
