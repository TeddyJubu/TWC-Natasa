// One post on the feed (DESIGN.md "Newsfeed"): the canvas's .post under a hairline ink rule — the author's round avatar,
// her name over when and where, her words and photos, then Like, Comment and Share (the canvas's words; a like and a
// comment are stored as loves and replies). Anything but a plain update says what it is in a dashed flag.
// Everything shown is something a member wrote: bodies are plain text, and a photo's alt text is the description she gave.
import * as React from "react";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { Link } from "@tanstack/react-router";
import { askConfirm } from "@/app/layout/confirm";
import { Refusal } from "@/app/refusal";
import { ShareMenu } from "@/app/share/ShareMenu";
import { cn } from "@/index";
import { ActButton, Avatar, Flag, FormAlert, Icon, IconButton, Img, Input, Spinner, TextButton } from "@/ui";
import { ring } from "@/app/layout/app-classes";
import { errorMessage } from "@/features/account/helpers";
import { KINDS, MAX_REPLY } from "./kinds";
import { ProfileLinks } from "./profile-links";
import { lovedLine, postedAgo, postedAt } from "./format";
import { useDeletePost, useDeleteReply, useLove, useReply } from "./mutations";
import type { FeedAuthor, FeedPost as Post, FeedReply } from "./queries";

/** Replies shown before "Show all". */
const FOLDED = 2;

/** Her name, linked to her member page when she has one and the reader may open it. */
function Name({ author }: { author: FeedAuthor }) {
  const links = React.useContext(ProfileLinks);
  return author.slug && links
    ? <Link to="/members/$slug" params={{ slug: author.slug }} className={cn("air-entry-name", ring)}>{author.name}</Link>
    : <span className="air-entry-name">{author.name}</span>;
}

const When = ({ iso }: { iso: string }) => <time dateTime={iso} title={postedAt(iso)}>{postedAgo(iso)}</time>;

/** Told when what she did came to nothing because the post was removed meanwhile: the post leaves the page with its own alert. */
type Gone = (lost: "like" | "comment") => void;
const removed = (error: Error) => error instanceof Refusal && error.status === 404;

/** `canReply`: false on a tier without feed posts (Tiers §2), which reads the thread but adds nothing to it. Every post
 *  drawn is a published one, so each has Share: the menu for its own link, `/feed?post=<id>` (`ShareMenu`). */
export function FeedPost({ post, canReply = true, onGone }: { post: Post; canReply?: boolean; onGone?: Gone }) {
  // A new article (SYE-61) reads as one, whatever kind its post is stored as.
  const kind = post.article ? { ...KINDS[post.kind], label: "Article" } : post.lookingFor ? { ...KINDS[post.kind], label: "Looking for" } : KINDS[post.kind];
  const love = useLove(post.id);
  const remove = useDeletePost(post.id);
  const [replying, setReplying] = React.useState(false);
  const replyField = React.useRef<HTMLInputElement>(null);
  const self = React.useRef<HTMLElement>(null);
  // While a love is on its way, show it as sent; the server's answer replaces it.
  const loved = love.isPending ? love.variables ?? post.loved : post.loved;
  const loves = post.loves + (loved === post.loved ? 0 : loved ? 1 : -1);

  function startReply() {
    setReplying(true);
    requestAnimationFrame(() => replyField.current?.focus());
  }
  async function deletePost() {
    if (!(await askConfirm("Delete this post? Its likes and comments go with it.", "Delete post", true))) return;
    // The post and its focused button go away: hand focus to the next post (else the one before, else the page), not <body>.
    const posts = [...document.querySelectorAll<HTMLElement>("article.air-entry")];
    const i = posts.indexOf(self.current!);
    const next = posts[i + 1] ?? posts[i - 1] ?? document.getElementById("main");
    // mutateAsync: a per-call onSuccess never runs once this post unmounts. A failure shows on the post (remove.isError).
    remove.mutateAsync().then(() => next?.focus(), () => {});
  }

  return (
    <article ref={self} tabIndex={-1} className={cn("air-entry", ring)} aria-label={`${kind.label} from ${post.author.name}`}>
      <header className="air-entry-h">
        <Avatar name={post.author.name} src={post.author.image} />
        <div className="air-entry-who">
          <Name author={post.author} />
          <p className="air-entry-meta">
            {/* One line on a wide page; on phones her work takes its own line, and the separator before it goes. */}
            <When iso={post.createdAt} />{post.author.neighborhood && ` · ${post.author.neighborhood}`}
            {post.author.line && <span className="air-entry-work"><span className="air-sep"> · </span>{post.author.line}</span>}
          </p>
        </div>
        {kind.label !== KINDS.update.label && <Flag>{kind.label}</Flag>}
        {post.canDelete && (
          <IconButton look="plain" label="Delete this post" onClick={deletePost} disabled={remove.isPending}>
            {remove.isPending ? <Spinner className="size-4" /> : <Icon name="trash" className="size-4" />}
          </IconButton>
        )}
      </header>
      {remove.isError && <FormAlert className="air-entry-alert">{errorMessage(remove.error)}</FormAlert>}
      {post.article ? (
        <div className="air-entry-b flex flex-col gap-1">
          <Link to="/articles/$slug" params={{ slug: post.article.slug }} className={cn("twc-link twc-hit twc-words font-serif text-2xl leading-tight", ring)}>{post.article.title}</Link>
          {post.article.excerpt && <p className="twc-words">{post.article.excerpt}</p>}
        </div>
      ) : post.body && <p className="air-entry-b">{post.body}</p>}
      {post.photos.length > 0 && <Photos post={post} />}
      <footer className="air-entry-act">
        <ActButton icon="heart" pressed={loved} count={loves} burst busy={love.isPending} aria-label={`Like, ${loves}`} onClick={() => love.mutate(!loved, { onError: (e) => { if (removed(e)) onGone?.("like"); } })}>
          Like
        </ActButton>
        {canReply && (
          <ActButton onClick={startReply} count={post.replies.length > 0 ? post.replies.length : undefined} aria-label={post.replies.length > 0 ? `Comment, ${post.replies.length}` : "Comment"}>
            Comment
          </ActButton>
        )}
        <ShareMenu kind="post" path={`/feed?post=${encodeURIComponent(post.id)}`} />
        {loves > 0 && <p className="air-entry-loved">{lovedLine(loves, loved, post.lovedBy)}</p>}
      </footer>
      {love.isError && <FormAlert className="air-entry-alert">{errorMessage(love.error)}</FormAlert>}
      {(post.replies.length > 0 || (replying && canReply)) && <Thread post={post} replying={replying && canReply} field={replyField} onGone={onGone} />}
    </article>
  );
}

/** One photo full width, two side by side, three or four in a grid. Each opens full size. */
function Photos({ post }: { post: Post }) {
  const n = post.photos.length;
  return (
    <div className={cn("air-entry-media", `is-${n}`)}>
      {post.photos.map((p, i) => (
        <a key={p.url} href={p.url} target="_blank" rel="noopener" className={ring}>
          <Img src={p.url} alt={p.alt || `Photo ${i + 1} of ${n} from ${post.author.name}`} loading="lazy" decoding="async"
            fallback={<span role="img" aria-label={p.alt || `Photo ${i + 1} of ${n} from ${post.author.name}`} className="air-entry-gone"><Icon name="image" /></span>} />
          <span className="sr-only"> (opens full size in a new tab)</span>
        </a>
      ))}
    </div>
  );
}

/** The replies (the latest two until she asks for all) and, once she presses Reply, a box to write one. */
function Thread({ post, replying, field, onGone }: { post: Post; replying: boolean; field: React.RefObject<HTMLInputElement | null>; onGone?: Gone }) {
  const [all, setAll] = React.useState(false);
  const [body, setBody] = React.useState("");
  const send = useReply(post.id);
  const remove = useDeleteReply(post.id);
  // "Show earlier replies" goes once they show: focus goes to the first of them (MEM-1).
  const land = useFocusLanding();
  const list = React.useRef<HTMLUListElement>(null);
  const shown = all ? post.replies : post.replies.slice(-FOLDED);
  const hidden = post.replies.length - shown.length;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (body.trim() && !send.isPending) send.mutate(body, { onSuccess: () => setBody((now) => (now === body ? "" : now)), onError: (e) => { if (removed(e)) onGone?.("comment"); } });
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
        <ul ref={list} aria-label={`Replies to ${post.author.name}`} className="grid gap-2">
          {shown.map((r) => (
            <li key={r.id} tabIndex={-1} className={cn("air-reply", ring)}>
              <Avatar name={r.author.name} src={r.author.image} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="text-[13px]"><Name author={r.author} /><span className="air-entry-meta air-reply-meta"><When iso={r.createdAt} />{r.author.neighborhood && ` · ${r.author.neighborhood}`}</span></p>
                <p className="air-reply-b">{r.body}</p>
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
          <Input ref={field} id={`reply-${post.id}`} aria-label={`Reply to ${post.author.name}`} value={body} onChange={(e) => setBody(e.target.value)} maxLength={MAX_REPLY}
            placeholder="Write a reply…" autoComplete="off" />
          <IconButton type="submit" look="solid" lean="right" label="Send reply" disabled={!body.trim() && !send.isPending} aria-disabled={send.isPending || undefined}>
            {send.isPending ? <Spinner /> : <Icon name="send" />}
          </IconButton>
        </form>
      )}
    </div>
  );
}
