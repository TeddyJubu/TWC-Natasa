// One conversation: who it is with, the messages (a log, the newest at the foot), and the box to write one. Keyed by its
// conversation where it is used, so a scroll and an error never follow her into another one; what she had typed stays in
// the session's cache and comes back with it (`MessagesController.draft`).
import * as React from "react";
import { askConfirm } from "@/app/layout/confirm";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { refusedWords } from "@/app/refusal";
import { cn } from "@/index";
import { ring } from "@/app/layout/app-classes";
import { Avatar, Button, DialogPresence, FormAlert, Heading, Icon, IconButton, Menu, MenuItem, MenuPanel, MenuTrigger, Spinner, TextButton, QueryGate, useToast } from "@/ui";
import { Composer } from "./Composer.tsx";
import { MessageBody } from "./MessageBody.tsx";
import { ReportDialog } from "./ReportDialog.tsx";
import { clock, postedAt, rowsOf, seenUnder, type Item, type Outgoing } from "./messages-format.ts";
import { useController, useStore, useThread, useVisible } from "./use-messages.ts";
import type { Person } from "./site.ts";
import type { Conversation, Message } from "./wire.ts";

/** How near the foot of the messages still counts as reading the newest. */
const AT_FOOT = 48;
const say = (e: unknown) => refusedWords(e, "That didn’t work. Please try again.");
const first = (name: string) => name.trim().split(/\s+/)[0] || name;

type Handle = { toFoot: () => void; focus: () => void };

export function ThreadView({ conversation: conv, person, focus, onBack }: { conversation: Conversation; person: Person | undefined; focus?: "composer" | "heading"; onBack: () => void }) {
  const c = useController();
  const id = conv.id;
  const name = person?.name ?? "this member";
  const thread = useThread(id);
  const unavailable = useStore(c.unavailable).has(id);
  const typing = useStore(c.typing).has(id);
  const heading = React.useRef<HTMLHeadingElement>(null);
  const box = React.useRef<HTMLTextAreaElement>(null);
  const closed = React.useRef<HTMLDivElement>(null);
  const body = React.useRef<Handle | null>(null);
  const land = useFocusLanding();
  const [text, setText] = React.useState(() => c.draft(id));
  const [problem, setProblem] = React.useState("");
  const [reporting, setReporting] = React.useState<Message | null>(null);
  const { toast, toastNode } = useToast();
  const cannotWrite = conv.blocked || person?.gone === true || unavailable;

  React.useEffect(() => { c.setDraft(id, text); }, [c, id, text]);
  // She chose this conversation: a keyboard goes to the box, a finger to the name (a keyboard on a phone would cover the messages).
  React.useEffect(() => {
    if (focus === "composer") (box.current ?? closed.current)?.focus();
    if (focus === "heading") heading.current?.focus();
  }, [focus]);

  const send = (words: string) => {
    c.send(id, words);
    setText("");
    setProblem("");
    body.current?.toFoot();
  };

  async function block() {
    if (!(await askConfirm(`Block ${name}? She won’t be told, but she won’t be able to write to you, and you won’t be able to write to her until you unblock her. What you both wrote stays here.`, `Block ${first(name)}`, true))) return;
    setProblem("");
    land(() => closed.current);
    c.setBlocked(id, true).catch((e: unknown) => setProblem(say(e)));
  }
  function unblock() {
    setProblem("");
    land(() => box.current);
    c.setBlocked(id, false).catch((e: unknown) => setProblem(say(e)));
  }

  return (
    <section className="msg-thread" aria-labelledby={`${id}-h`}>
      <header className="msg-thread-h">
        <IconButton look="plain" label="Back to your conversations" className="msg-back" onClick={onBack}><Icon name="arrow-left" className="size-5" /></IconButton>
        <Avatar name={name} src={person?.image} size="xl" />
        <div className="msg-thread-who">
          <Heading level={2} size="sm"><span id={`${id}-h`} ref={heading} tabIndex={-1} className="outline-none" title={name}>{name}</span></Heading>
          {person?.area && <p className="msg-row-area">{person.area}</p>}
        </div>
        <Menu>
          <MenuTrigger render={<IconButton look="plain" label={`More about ${name}`}><Icon name="ellipsis" className="size-5" /></IconButton>} />
          <MenuPanel>
            {person?.slug && <MenuItem icon="circle-user-round" render={<a href={`/members/${person.slug}`} />}>See profile</MenuItem>}
            {conv.blocked
              ? <MenuItem icon="lock" onClick={unblock}>Unblock {first(name)}</MenuItem>
              : <MenuItem icon="octagon-alert" onClick={() => void block()}>Block {first(name)}</MenuItem>}
          </MenuPanel>
        </Menu>
      </header>

      <QueryGate query={thread} what="this conversation" rows={4}>
        {(data) => (
          <Body
            ref={body} conversation={conv} name={name} messages={data.messages} earlier={data.earlier}
            onReport={setReporting} onProblem={setProblem} onRestore={(words) => setText((now) => (now ? `${words}\n${now}` : words))}
          />
        )}
      </QueryGate>

      <p className="msg-typing" aria-hidden={!typing || undefined}>{typing ? `${first(name)} is writing…` : ""}</p>
      {problem && <FormAlert>{problem}</FormAlert>}
      {cannotWrite ? (
        <div ref={closed} tabIndex={-1} className="msg-closed outline-none">
          <p>
            {conv.blocked ? `You’ve blocked ${name}. You can’t write to each other until you unblock her.`
              : person?.gone ? `${name} isn’t here any more, or isn’t someone you can write to right now. You can still read what you wrote.`
              : `You can’t write to ${name} right now. You can still read what you wrote.`}
          </p>
          {conv.blocked && <Button size="compact" variant="outline" onClick={unblock}>Unblock {first(name)}</Button>}
        </div>
      ) : (
        <Composer name={name} text={text} onText={setText} onSend={send} onTyping={() => c.noteTyping(id)} inputRef={box} />
      )}

      <DialogPresence when={reporting}>
        {(m) => <ReportDialog message={m} name={name} onClose={() => setReporting(null)} onDone={() => { setReporting(null); toast("Thank you. The team will read your report.", { done: true }); }} />}
      </DialogPresence>
      {toastNode}
    </section>
  );
}

/** The messages and what goes with them: the log, its read marks, its announcements and its "New messages" button. */
function Body({ ref, conversation: conv, name, messages, earlier, onReport, onProblem, onRestore }: {
  ref: React.Ref<Handle>; conversation: Conversation; name: string; messages: Message[]; earlier: boolean; onReport: (m: Message) => void; onProblem: (words: string) => void; onRestore: (words: string) => void;
}) {
  const c = useController();
  const me = c.me();
  const id = conv.id;
  const visible = useVisible();
  const outbox = useStore(c.outbox);
  const outgoing = React.useMemo(() => outbox.get(id) ?? [], [outbox, id]);
  const log = React.useRef<HTMLDivElement>(null);
  const foot = React.useRef(true);
  const [atFoot, setAtFoot] = React.useState(true);
  const [unseen, setUnseen] = React.useState(false);
  const [loadingEarlier, setLoadingEarlier] = React.useState(false);
  const [earlierError, setEarlierError] = React.useState("");
  const [note, setNote] = React.useState("");
  // On a touch screen a press on a message brings up its menu button (there is no hover to do it).
  const [picked, setPicked] = React.useState<string | null>(null);
  const land = useFocusLanding();
  const oldest = messages[0]?.id, newest = messages.at(-1)?.id;
  const was = React.useRef({ oldest, newest, height: 0, out: outgoing.length });

  const inner = React.useRef<HTMLDivElement>(null);
  const toFoot = React.useCallback(() => {
    foot.current = true;
    setAtFoot(true);
    setUnseen(false);
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  React.useImperativeHandle(ref, () => ({ toFoot, focus: () => log.current?.focus() }), [toFoot]);

  // At the foot she stays at the foot; reading further up, earlier messages push nothing and a new one only says so.
  React.useLayoutEffect(() => {
    const el = log.current, before = was.current;
    if (!el) return;
    const own = outgoing.length > before.out;
    if (before.height && oldest !== undefined && before.oldest !== undefined && oldest < before.oldest) el.scrollTop += el.scrollHeight - before.height;
    else if (foot.current || own) { foot.current = true; el.scrollTop = el.scrollHeight; }
    else if (newest !== undefined && newest > (before.newest ?? 0)) setUnseen(true);
    was.current = { oldest, newest, height: el.scrollHeight, out: outgoing.length };
  }, [oldest, newest, messages.length, outgoing.length]);

  // Fonts and photos arrive after the first draw, and a keyboard or a growing box shrinks the window: at the foot she stays at the foot.
  React.useEffect(() => {
    const el = log.current, content = inner.current;
    if (!el || !content || typeof ResizeObserver === "undefined") return;
    const stick = () => { if (foot.current) el.scrollTop = el.scrollHeight; };
    const watch = new ResizeObserver(stick);
    watch.observe(el); watch.observe(content);
    return () => watch.disconnect();
  }, []);

  // What has been read: only with the conversation open, the tab in front and the newest in view.
  const lastOther = [...messages].reverse().find((m) => m.from !== me && !m.deleted)?.id ?? 0;
  React.useEffect(() => {
    if (visible && atFoot && newest !== undefined && lastOther > conv.myRead) void c.markRead(id, newest);
  }, [c, id, visible, atFoot, newest, lastOther, conv.myRead]);

  // One polite announcement for what comes in (never for what she sends, or for earlier messages being read).
  const announced = React.useRef(newest);
  React.useEffect(() => {
    const from = announced.current;
    announced.current = newest;
    if (from === undefined || newest === undefined || newest <= from) return;
    const fresh = messages.filter((m) => m.id > from && m.from !== me && !m.deleted);
    if (!fresh.length) return;
    const said = fresh.length === 1 ? `${first(name)}: ${fresh[0]!.body.slice(0, 200)}` : `${fresh.length} new messages from ${first(name)}`;
    setNote((was) => (was === said ? `${said}\u200b` : said));
  }, [newest, messages, me, name]);

  async function loadEarlier() {
    if (loadingEarlier) return;
    setLoadingEarlier(true); setEarlierError("");
    land(() => log.current); // the button goes with the last page
    try { await c.loadEarlier(id); } catch (e) { setEarlierError(say(e)); } finally { setLoadingEarlier(false); }
  }

  async function drop(m: Message) {
    if (!(await askConfirm("Delete this message? It disappears for both of you.", "Delete message", true))) return;
    onProblem("");
    c.deleteMessage(m.id).then(() => log.current?.focus(), (e: unknown) => onProblem(say(e)));
  }

  const rows = React.useMemo(() => rowsOf(messages, outgoing, me), [messages, outgoing, me]);
  const seen = seenUnder(messages, me, conv.theirRead);
  const out = (o: Outgoing) => (
    <>
      {o.state === "sending" && <p className="msg-state" role="status">Sending…</p>}
      {o.state === "failed" && (
        <p className="msg-state" role="alert" data-failed>
          Not sent.{" "}
          {o.retry
            ? <TextButton onClick={() => c.retry(id)}>Try again</TextButton>
            : <>{o.error} <TextButton onClick={() => { onRestore(c.discard(id, o.clientId)); onProblem(""); }}>Put it back in the box</TextButton></>}
        </p>
      )}
    </>
  );

  return (
    <div className="msg-log-wrap">
      <div
        ref={log} role="log" aria-live="off" aria-label={`Messages with ${name}`} aria-busy={loadingEarlier || undefined} tabIndex={0} className={cn("msg-log", ring)}
        onScroll={(e) => {
          const el = e.currentTarget;
          foot.current = el.scrollHeight - el.scrollTop - el.clientHeight < AT_FOOT;
          setAtFoot(foot.current);
          if (foot.current) setUnseen(false);
        }}
      >
        <div ref={inner} className="msg-log-in">
        {earlier && (
          <TextButton className="msg-earlier" aria-disabled={loadingEarlier || undefined} onClick={() => void loadEarlier()}>
            {loadingEarlier ? <><Spinner className="size-4" /> Loading…</> : "Earlier messages"}
          </TextButton>
        )}
        {earlierError && <FormAlert>{earlierError}</FormAlert>}
        {rows.length === 0 ? <p className="msg-none">Nothing here yet. Say hello to {first(name)}.</p> : (
          <ol className="msg-rows">
            {rows.map((row) => row.kind === "day" ? (
              <li key={row.key} className="msg-day"><h3><time dateTime={row.iso}>{row.label}</time></h3></li>
            ) : (
              <li key={row.key} className="msg-run" data-mine={row.mine || undefined}>
                <p className="msg-run-h">
                  <span className="msg-who">{row.mine ? "You" : first(name)}</span>
                  <time dateTime={row.createdAt} title={postedAt(row.createdAt)}>{clock(row.createdAt)}</time>
                </p>
                <ul className="msg-bubbles">
                  {row.items.map((item) => (
                    <Bubble key={item.key} item={item} mine={row.mine} name={name} seen={item.message?.id === seen} picked={picked === item.key} onPick={() => setPicked((now) => (now === item.key ? null : item.key))} onReport={onReport} onDelete={drop} outgoing={out} />
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        )}
        </div>
      </div>
      {unseen && <Button variant="outline" size="compact" className="msg-new" onClick={() => { toFoot(); log.current?.focus(); }}><Icon name="arrow-down" className="size-4" />New messages</Button>}
      <p role="status" aria-live="polite" className="sr-only">{note}</p>
    </div>
  );
}

function Bubble({ item, mine, name, seen, picked, onPick, onReport, onDelete, outgoing }: {
  item: Item; mine: boolean; name: string; seen: boolean; picked: boolean; onPick: () => void; onReport: (m: Message) => void; onDelete: (m: Message) => void; outgoing: (o: Outgoing) => React.ReactNode;
}) {
  const m = item.message, o = item.out;
  if (m?.deleted) return <li className="msg-b"><p className="msg-gone">Message deleted</p></li>;
  const words = m?.body ?? o?.body ?? "";
  return (
    <li className="msg-b" data-state={o?.state} data-sending={o?.state === "sending" || undefined} data-picked={picked || undefined}>
      <div className="msg-bwrap">
        <div className="msg-bubble" onClick={(e) => { if (m && !(e.target as Element).closest("a")) onPick(); }}>
          <span className="sr-only">{mine ? "You: " : `${first(name)}: `}</span>
          <MessageBody body={words} />
        </div>
        {m && (
          <Menu>
            <MenuTrigger render={<IconButton look="plain" label={mine ? "More about your message" : `More about ${first(name)}’s message`} className="msg-b-menu"><Icon name="ellipsis" className="size-4" /></IconButton>} />
            <MenuPanel align={mine ? "end" : "start"}>
              {mine
                ? <MenuItem icon="trash" onClick={() => onDelete(m)}>Delete message</MenuItem>
                : <MenuItem icon="flag" onClick={() => onReport(m)}>Report message</MenuItem>}
            </MenuPanel>
          </Menu>
        )}
      </div>
      {o && outgoing(o)}
      {seen && <p className="msg-seen">Seen</p>}
    </li>
  );
}
