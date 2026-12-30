// One post on the feed (DESIGN.md "Newsfeed"): a card in the colour of its kind (`data-kind`) — the author's round
// avatar, her name over when and where, her words large, her photos, a poll or the post she quotes, then Like, Comment,
// Repost, Save and Share (a like and a comment are stored as loves and replies). Anything but a plain update says what it
// is in a bold word at the card's corner, beside the menu of everything else she can do with it (PostMenu).
// Everything shown is something a member wrote: bodies are plain text, and a photo's alt text is the description she gave.
import * as React from "react";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { Link } from "@tanstack/react-router";
import { askConfirm } from "@/app/layout/confirm";
import { Refusal } from "@/app/refusal";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { ShareMenu } from "@/app/share/ShareMenu";
import { cn } from "@/index";
import { ActButton, ActWords, Avatar, Button, FormAlert, GrowText, Icon, IconButton, Menu, MenuItem, MenuPanel, MenuTrigger, Notice, Spinner, TextButton, actClass, growField } from "@/ui";
import { ring } from "@/app/layout/app-classes";
import { errorMessage } from "@/features/account/helpers";
import { KINDS, MAX_POST, MAX_REPLY } from "./kinds";
import { AUDIENCE_MARK } from "./audience";
import { useDesk } from "./desk-context";
import { FeedText } from "./FeedText";
import { lovedLine, postedAgo, postedAt } from "./format";
import { useDeletePost, useDeleteReply, useEditPost, useLove, useLoveReply, useReply, useRepost, useSave } from "./mutations";
import { PostMenu } from "./PostMenu";
import { PollView, QuoteCard } from "./PostParts";
import { PostPhotos } from "./PostPhotos";
import type { FeedAuthor, FeedPost as Post, FeedReply } from "./queries";
import { useMentions } from "./use-mentions";

/** Replies shown before "Show all". */
const FOLDED = 2;

/** Her name, linked to her member page when she has one and the reader may open it. */
function Name({ author }: { author: FeedAuthor }) {
  return author.slug
    ? <Link to="/members/$slug" params={{ slug: author.slug }} className={cn("air-entry-name", ring)}>{author.name}</Link>
    : <span className="air-entry-name">{author.name}</span>;
}

const When = ({ iso }: { iso: string }) => <time dateTime={iso} title={postedAt(iso)}>{postedAgo(iso)}</time>;

/** Told when what she did came to nothing because the post was removed meanwhile: the post leaves the page with its own alert. */
type Gone = (lost: "like" | "comment") => void;
const removed = (error: Error) => error instanceof Refusal && error.status === 404;

/** Where its Share leads: a post or an article its writer made public has a page anyone can open, any other the newsfeed's own link. */
const sharedPath = (post: Post) => (post.audience !== "public" ? `/feed?post=${encodeURIComponent(post.id)}`
  : post.article ? `/articles/${encodeURIComponent(post.article.slug)}` : `/posts/${encodeURIComponent(post.id)}`);

/** On her own, how to let people outside the club open it. */
const shareHint = (post: Post) => (!post.mine || post.audience === "public" || post.lookingFor ? undefined
  : post.article ? "To share it outside the club, edit the article and choose who can see it." : "To share it outside the club, choose “Who can see this” in its menu.");

/** `canReply`: false on a tier without feed posts (Tiers §2), which reads the thread, likes and saves, but adds nothing.
 *  Every post drawn is a published one, so each has Share: the menu for its own link (`sharedPath`, `ShareMenu`).
 *  `whole`: the one post she opened, with all its words and replies. */
export function FeedPost({ post, canReply = true, whole, onGone }: { post: Post; canReply?: boolean; whole?: boolean; onGone?: Gone }) {
  // A new article (SYE-61) reads as one, whatever kind its post is stored as.
  const kind = post.article ? { ...KINDS[post.kind], label: "Article" } : post.lookingFor ? { ...KINDS[post.kind], label: "Looking for" } : KINDS[post.kind];
  const desk = useDesk();
  const love = useLove(post.id);
  const save = useSave(post.id);
  const remove = useDeletePost(post.id);
  // `to`: the member whose reply she answers; its Reply puts her @name in the box.
  const [replying, setReplying] = React.useState<{ to?: FeedAuthor; turn: number } | null>(null);
  const [editing, setEditing] = React.useState(false);
  const self = React.useRef<HTMLElement>(null);
  // While a love is on its way, show it as sent; the server's answer replaces it.
  const loved = love.isPending ? love.variables ?? post.loved : post.loved;
  const loves = post.loves + (loved === post.loved ? 0 : loved ? 1 : -1);
  const saved = save.isPending ? save.variables ?? post.saved : post.saved;
  const startReply = (to?: FeedAuthor) => setReplying((was) => ({ to, turn: (was?.turn ?? 0) + 1 }));

  async function deletePost() {
    if (!(await askConfirm("Delete this post? Its likes and comments go with it.", "Delete post", true))) return;
    // The post and its focused button go away: hand focus to the next post (else the one before, else the page), not <body>.
    const posts = [...document.querySelectorAll<HTMLElement>("article.air-entry")];
    const i = posts.indexOf(self.current!);
    const next = posts[i + 1] ?? posts[i - 1] ?? document.getElementById("main");
    // mutateAsync: a per-call onSuccess never runs once this post unmounts. A failure shows on the post (remove.isError).
    remove.mutateAsync().then(() => next?.focus(), () => {});
  }
  function doneEditing() {
    setEditing(false);
    requestAnimationFrame(() => self.current?.focus({ preventScroll: true }));
  }

  return (
    <article ref={self} tabIndex={-1} className={cn("air-entry", ring)} data-kind={post.article ? "article" : post.kind} aria-label={`${kind.label} from ${post.author.name}`}>
      {post.repostedBy && <p className="air-entry-why"><Icon name="repeat-2" />{post.repostedBy.name} reposted</p>}
      <header className="air-entry-h">
        <Avatar name={post.author.name} src={post.author.image} size="post" />
        <div className="air-entry-who">
          <Name author={post.author} />
          <p className="air-entry-meta">
            {/* One line on a wide page; on phones her work takes its own line, and the separator before it goes. */}
            <Link to="/feed" search={{ post: post.id }} className={cn("air-entry-when", ring)}><When iso={post.createdAt} /><span className="sr-only">, open this post</span></Link>
            {post.edited && " · Edited"}{post.author.area && ` · ${post.author.area}`}
            {AUDIENCE_MARK[post.audience] && <> · <span className="sr-only">Who can see it: </span>{AUDIENCE_MARK[post.audience]}</>}
            {post.author.line && <span className="air-entry-work"><span className="air-sep"> · </span>{post.author.line}</span>}
          </p>
        </div>
        {kind.label !== KINDS.update.label && <p className="air-entry-kind">{kind.label}</p>}
        {remove.isPending ? <Spinner className="size-4" /> : <PostMenu post={post} onEdit={() => setEditing(true)} onDelete={deletePost} />}
      </header>
      {post.reports && <Notice className="air-entry-alert text-sm"><p><b>Reported by {post.reports.count === 1 ? "a member" : `${post.reports.count} members`}.</b> {post.reports.reasons.join(". ")}. Only admins see this. The post’s menu deletes it or keeps it.</p></Notice>}
      {remove.isError && <FormAlert className="air-entry-alert">{errorMessage(remove.error)}</FormAlert>}
      {editing ? <EditPost post={post} onDone={doneEditing} /> : post.article ? (
        <div className="air-entry-art">
          <Link to="/articles/$slug" params={{ slug: post.article.slug }} className={cn("twc-link twc-words twc-hit air-entry-title", ring)}>{post.article.title}</Link>
          {post.article.excerpt && <p className="twc-words">{post.article.excerpt}</p>}
        </div>
      ) : post.body && <FeedText body={post.body} mentions={post.mentions} whole={whole} className="air-entry-b" />}
      {post.poll && <PollView postId={post.id} poll={post.poll} />}
      {post.photos.length > 0 && <PostPhotos photos={post.photos} from={post.author.name} onLook={desk.look && ((at) => desk.look!(post, at))} />}
      {post.quote !== undefined && <QuoteCard post={post.quote} />}
      <footer className="air-entry-act">
        <ActButton tight icon="heart" pressed={loved} count={loves || undefined} burst busy={love.isPending} aria-label={`Like, ${loves}`} onClick={() => love.mutate(!loved, { onError: (e) => { if (removed(e)) onGone?.("like"); } })}>
          Like
        </ActButton>
        {canReply && (
          <ActButton tight icon="message-circle" onClick={() => startReply()} count={post.replies.length > 0 ? post.replies.length : undefined} aria-label={post.replies.length > 0 ? `Comment, ${post.replies.length}` : "Comment"}>
            Comment
          </ActButton>
        )}
        {canReply && <Repost post={post} />}
        <ActButton tight icon="bookmark" className="air-act-save" pressed={saved} busy={save.isPending} onClick={() => save.mutate(!saved)}>Save</ActButton>
        <ShareMenu kind={post.article && post.audience === "public" ? "article" : "post"} audience={post.audience} path={sharedPath(post)} hint={shareHint(post)} tight />
        {loves > 0 && <p className="air-entry-loved">{lovedLine(loves, loved, post.lovedBy)}</p>}
      </footer>
      {(love.isError || save.isError) && <FormAlert className="air-entry-alert">{errorMessage(love.error ?? save.error)}</FormAlert>}
      {(post.replies.length > 0 || (replying && canReply)) && <Thread post={post} canReply={canReply} replying={canReply ? replying : null} onReply={startReply} whole={whole} onGone={onGone} />}
    </article>
  );
}

/** Repost: pass it on as it is, or quote it with words of her own. Her own post she can only quote. */
function Repost({ post }: { post: Post }) {
  const desk = useDesk();
  const repost = useRepost(post.id);
  const on = repost.isPending ? repost.variables ?? post.reposted : post.reposted;
  const n = post.reposts + (on === post.reposted ? 0 : on ? 1 : -1);
  const send = (next: boolean) => repost.mutate(next, {
    onSuccess: () => desk.say(next ? (post.audience === "area" ? "Reposted to your constellation" : "Reposted") : "Repost taken back", true),
    onError: (error) => desk.say(errorMessage(error)),
  });
  if (post.mine) return <ActButton tight icon="repeat-2" count={n || undefined} aria-label={n ? `Quote, reposted ${n} ${n === 1 ? "time" : "times"}` : "Quote"} onClick={() => desk.quote?.(post)}>Quote</ActButton>;
  return (
    <Menu>
      <MenuTrigger className={actClass({ tight: true }, "air-act-repost")} data-on={on || undefined} aria-label={`${on ? "Reposted" : "Repost"}${n ? `, ${n}` : ""}`}>
        <Icon name="repeat-2" /><ActWords count={n || undefined}>{on ? "Reposted" : "Repost"}</ActWords>
      </MenuTrigger>
      <MenuPanel align="start">
        <MenuItem icon="repeat-2" onSelect={() => send(!on)}>{on ? "Take back your repost" : "Repost"}</MenuItem>
        <MenuItem icon="square-pen" onSelect={() => desk.quote?.(post)}>Quote</MenuItem>
      </MenuPanel>
    </Menu>
  );
}

/** Her own words, changed in their place (within the hour; the server decides). */
function EditPost({ post, onDone }: { post: Post; onDone: () => void }) {
  const [body, setBody] = React.useState(post.body);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const mentions = useMentions({ value: body, onValue: setBody, audience: post.audience, field });
  const edit = useEditPost(post.id);
  const dirty = body.trim() !== post.body;
  useUnsavedGuard(dirty, "your changes to this post");
  React.useEffect(() => { const el = field.current; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); }, []);
  const save = () => (dirty ? edit.mutate({ body: body.trim(), mentions: mentions.numbers(body) }, { onSuccess: onDone }) : onDone());
  return (
    <form className="air-entry-edit" onSubmit={(e) => { e.preventDefault(); if (!edit.isPending) save(); }}>
      <div className="relative">
        <GrowText {...mentions.props} ref={field} aria-label="Your post" value={body} onText={setBody} maxLength={MAX_POST} className={growField}
          onKeyDown={(e) => {
            mentions.props.onKeyDown(e);
            if (e.defaultPrevented || e.isPropagationStopped()) return;
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); }
            if (e.key === "Escape" && !dirty) onDone();
          }} />
        {mentions.list}
      </div>
      {edit.isError && <FormAlert>{errorMessage(edit.error)}</FormAlert>}
      <div className="air-entry-edit-foot">
        <Button type="submit" size="compact" busy={edit.isPending} busyLabel="Saving…" disabled={!body.trim() && post.photos.length === 0}>Save</Button>
        <Button variant="outline" size="compact" disabled={edit.isPending} onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

/** The replies (the latest two until she asks for all) and, once she presses Comment or Reply, a box to write one. */
function Thread({ post, canReply, replying, onReply, whole, onGone }: { post: Post; canReply: boolean; replying: { to?: FeedAuthor; turn: number } | null; onReply: (to?: FeedAuthor) => void; whole?: boolean; onGone?: Gone }) {
  const [all, setAll] = React.useState(!!whole);
  const [body, setBody] = React.useState("");
  const field = React.useRef<HTMLTextAreaElement>(null);
  const mentions = useMentions({ value: body, onValue: setBody, postId: post.id, field });
  const send = useReply(post.id);
  const remove = useDeleteReply(post.id);
  // "Show earlier replies" goes once they show: focus goes to the first of them (MEM-1).
  const land = useFocusLanding();
  const list = React.useRef<HTMLUListElement>(null);
  const shown = all ? post.replies : post.replies.slice(-FOLDED);
  const hidden = post.replies.length - shown.length;

  // Each press of Comment or Reply comes to the box; Reply puts the name of the member she answers in front, once.
  React.useEffect(() => {
    if (!replying) return;
    const at = replying.to ? `@${replying.to.name} ` : "";
    if (at) setBody((now) => (now.includes(at.trim()) ? now : at + now));
    requestAnimationFrame(() => { const el = field.current; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); });
  }, [replying]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (body.trim() && !send.isPending) send.mutate({ body, mentions: mentions.numbers(body) }, { onSuccess: () => setBody((now) => (now === body ? "" : now)), onError: (e) => { if (removed(e)) onGone?.("comment"); } });
  }
  async function deleteReply(r: FeedReply, button: HTMLElement) {
    if (!(await askConfirm("Delete this reply?", "Delete reply", true))) return;
    const post = button.closest("article"); // its button goes with it, so focus returns to the post
    remove.mutateAsync(r.id).then(() => post?.focus(), () => {});
  }

  return (
    <div className="air-thread">
      {hidden > 0 && (
        <TextButton onClick={() => { setAll(true); land(() => list.current?.querySelector("li")); }} className="air-thread-more">
          Show {hidden === 1 ? "1 earlier reply" : `${hidden} earlier replies`}
        </TextButton>
      )}
      {shown.length > 0 && (
        <ul ref={list} aria-label={`Replies to ${post.author.name}`} className="grid gap-4">
          {shown.map((r) => (
            <li key={r.id} tabIndex={-1} className={cn("air-reply", ring)}>
              <Avatar name={r.author.name} src={r.author.image} size="md" />
              <div className="min-w-0 flex-1">
                <p><Name author={r.author} /><span className="air-entry-meta air-reply-meta"><When iso={r.createdAt} />{r.author.area && ` · ${r.author.area}`}</span></p>
                <FeedText body={r.body} mentions={r.mentions} className="air-reply-b" />
                <ReplyActions postId={post.id} reply={r} onReply={canReply ? () => onReply(r.author) : undefined} />
              </div>
              {r.canDelete && (
                <IconButton look="plain" label={`Delete reply from ${r.author.name}`} onClick={(e) => deleteReply(r, e.currentTarget)} disabled={remove.isPending && remove.variables === r.id}>
                  <Icon name="trash" className="size-3.5" />
                </IconButton>
              )}
            </li>
          ))}
        </ul>
      )}
      {(send.isError || remove.isError) && <FormAlert className="justify-self-stretch">{errorMessage(send.error ?? remove.error)}</FormAlert>}
      {replying && (
        <form onSubmit={submit} className="air-reply-in" aria-busy={send.isPending || undefined}>
          <div className="relative min-w-0 flex-1">
            <GrowText {...mentions.props} oneLine ref={field} id={`reply-${post.id}`} aria-label={`Reply to ${post.author.name}`} value={body} onText={setBody} maxLength={MAX_REPLY} className={growField}
              placeholder="Write a reply…" autoComplete="off" />
            {mentions.list}
          </div>
          <IconButton type="submit" look="solid" lean="right" label="Send reply" disabled={!body.trim() && !send.isPending} aria-disabled={send.isPending || undefined}>
            {send.isPending ? <Spinner /> : <Icon name="send" />}
          </IconButton>
        </form>
      )}
    </div>
  );
}

function ReplyActions({ postId, reply, onReply }: { postId: string; reply: FeedReply; onReply?: () => void }) {
  const love = useLoveReply(postId, reply.id);
  const desk = useDesk();
  const loved = love.isPending ? love.variables ?? reply.loved : reply.loved;
  const n = reply.loves + (loved === reply.loved ? 0 : loved ? 1 : -1);
  const whose = `${reply.author.name}’s reply`;
  return (
    <div className="air-reply-act">
      <ActButton small icon="heart" pressed={loved} burst count={n || undefined} busy={love.isPending} aria-label={`Like ${whose}${n ? `, ${n}` : ""}`}
        onClick={() => love.mutate(!loved, { onError: (error) => desk.say(errorMessage(error)) })}>Like</ActButton>
      {onReply && <ActButton small icon="reply" aria-label={`Reply to ${reply.author.name}`} onClick={onReply}>Reply</ActButton>}
    </div>
  );
}
