// One room: who's in it (RoomDots), then the chat, the prototype's .chat: its name, the messages with the newest at the
// bottom, and the box to write one. Words are drawn as text. Keyed by its room where it is used, so a draft, a scroll and an
// error never follow her into another one.
import * as React from "react";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "@/index";
import { ring } from "@/app/layout/app-classes";
import { askConfirm } from "@/app/layout/confirm";
import { canRetry } from "@/app/refusal";
import { errorMessage } from "@/features/account/helpers";
import { postedAgo, postedAt } from "@/features/feed/format";
import { Avatar, Button, FormAlert, Heading, Icon, IconButton, LineField, LoadError, QueryGate, Spinner, TextButton } from "@/ui";
import { MAX_MESSAGE, type Channel } from "./channels";
import type { RoomRef } from "./fns";
import { RoomDots } from "./RoomDots";
import { useDeleteMessage, useEarlierMessages, useLeaveRoom, useSendMessage } from "./mutations";
import { roomQuery, type Room, type RoomMessage } from "./queries";

/** How near the foot of the messages still counts as reading the newest. */
const AT_FOOT = 48;

export function RoomChat({ place, channel, onLeave }: { place: RoomRef; channel: Channel; onLeave?: () => void }) {
  const qc = useQueryClient();
  const room = useQuery(roomQuery(place));
  // Refused: she left it, or changed plan, in another tab. What was read here goes, and the channels are asked for again.
  if (room.error && !canRetry(room.error)) {
    return <LoadError message={errorMessage(room.error)} error={room.error} onRetry={() => Promise.all([qc.invalidateQueries({ queryKey: ["rooms"] }), room.refetch()])} />;
  }
  return <QueryGate query={room} what="this room" rows={4}>{(data) => <><RoomDots people={data.people} more={data.more} online={data.online} /><Chat place={place} channel={channel} room={data} onLeave={onLeave} /></>}</QueryGate>;
}

function Chat({ place, channel, room, onLeave }: { place: RoomRef; channel: Channel; room: Room; onLeave?: () => void }) {
  const [text, setText] = React.useState("");
  const [unseen, setUnseen] = React.useState(false);
  const send = useSendMessage(place);
  const earlier = useEarlierMessages(place);
  const log = React.useRef<HTMLDivElement>(null);
  const foot = React.useRef(true);
  const land = useFocusLanding();
  const { messages } = room;
  const oldest = messages[0]?.id, newest = messages.at(-1)?.id;
  const was = React.useRef({ oldest, newest, height: 0 });

  // At the foot she stays at the foot; reading further up, earlier messages push nothing and a new one only says so.
  React.useLayoutEffect(() => {
    const el = log.current!, before = was.current;
    if (before.height && oldest !== undefined && before.oldest !== undefined && oldest < before.oldest) el.scrollTop += el.scrollHeight - before.height;
    else if (foot.current) el.scrollTop = el.scrollHeight;
    else if (newest !== undefined && newest > (before.newest ?? 0)) setUnseen(true);
    was.current = { oldest, newest, height: el.scrollHeight };
  }, [oldest, newest, messages.length]);
  const toFoot = () => {
    foot.current = true;
    setUnseen(false);
    log.current!.scrollTop = log.current!.scrollHeight;
  };

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() || send.isPending) return;
    foot.current = true; // her own message comes into view
    // Only what was sent goes from the box: she may have begun the next message meanwhile.
    send.mutate(text, { onSuccess: () => { setText((now) => (now === text ? "" : now)); setUnseen(false); } });
  }

  return (
    <div className="air-chat">
      <header className="air-chat-h">
        <Heading level={2} size="sm">{channel.name}</Heading>
        {channel.private && <Leave place={place} name={channel.name} onLeave={onLeave} />}
      </header>
      <div
        ref={log} role="log" aria-label={`Messages in ${channel.name}`} aria-busy={earlier.isPending || undefined} tabIndex={0} className={cn("air-chat-log", ring)}
        onScroll={(e) => {
          const el = e.currentTarget;
          foot.current = el.scrollHeight - el.scrollTop - el.clientHeight < AT_FOOT;
          if (foot.current) setUnseen(false);
        }}
      >
        {room.earlier && <TextButton className="air-chat-more" aria-disabled={earlier.isPending || undefined} onClick={() => {
          if (earlier.isPending) return;
          land(() => log.current); // the button goes with the last page (MEM-1)
          earlier.mutate(oldest!);
        }}>{earlier.isPending ? "Loading…" : "Earlier messages"}</TextButton>}
        {earlier.isError && <FormAlert>{errorMessage(earlier.error)}</FormAlert>}
        {messages.length === 0 ? <p className="air-chat-none">Nothing here yet. Say hello and tell us what brings you here.</p> : (
          <ul>{messages.map((m) => <Message key={m.id} place={place} message={m} onGone={() => log.current?.focus()} />)}</ul>
        )}
      </div>
      {unseen && <Button variant="outline" size="compact" className="air-chat-new" onClick={toFoot}><Icon name="arrow-down" />New messages</Button>}
      <form className="air-chat-in" onSubmit={submit}>
        <LineField value={text} onValue={setText} maxLength={MAX_MESSAGE} aria-label="Message" placeholder={`Message ${channel.name}`} autoComplete="off" enterKeyHint="send" />
        <Button type="submit" size="caps" busy={send.isPending}>Send</Button>
      </form>
      {send.isError && <FormAlert>{errorMessage(send.error)}</FormAlert>}
    </div>
  );
}

function Message({ place, message: m, onGone }: { place: RoomRef; message: RoomMessage; onGone: () => void }) {
  const remove = useDeleteMessage(place);
  async function drop() {
    if (!(await askConfirm("Delete this message? It goes for everyone in the room.", "Delete message", true))) return;
    // Its button goes with it, so focus goes to the messages. mutateAsync: a per-call onSuccess never runs once this unmounts.
    remove.mutateAsync(m.id).then(onGone, () => {});
  }
  return (
    <li className="air-msg">
      <Avatar name={m.author.name} src={m.author.image} size="sm" />
      <div className="min-w-0 flex-1">
        <p className="air-msg-h">
          {m.author.slug ? <Link to="/members/$slug" params={{ slug: m.author.slug }} className={cn("air-msg-n", ring)}>{m.author.name}</Link> : <span className="air-msg-n">{m.author.name}</span>}
          <time dateTime={m.createdAt} title={postedAt(m.createdAt)}>{postedAgo(m.createdAt)}</time>
        </p>
        <p className="air-msg-b">{m.body}</p>
        {remove.isError && <FormAlert>{errorMessage(remove.error)}</FormAlert>}
      </div>
      {m.canDelete && (
        <IconButton look="plain" label="Delete this message" onClick={drop} disabled={remove.isPending}>
          {remove.isPending ? <Spinner className="size-4" /> : <Icon name="trash" className="size-4" />}
        </IconButton>
      )}
    </li>
  );
}

/** Out of a Private room, whenever she likes. */
function Leave({ place, name, onLeave }: { place: RoomRef; name: string; onLeave?: () => void }) {
  const leave = useLeaveRoom(place);
  async function go() {
    if (await askConfirm(`Leave ${name}? You won’t see its messages any more. What you wrote stays for the women in the room unless you delete it first. You can join again whenever you like.`, "Leave room")) { onLeave?.(); leave.mutate(); }
  }
  return (
    <>
      <TextButton onClick={go} aria-disabled={leave.isPending || undefined}>{leave.isPending ? "Leaving…" : "Leave this room"}</TextButton>
      {leave.isError && <FormAlert className="basis-full">{errorMessage(leave.error)}</FormAlert>}
    </>
  );
}
