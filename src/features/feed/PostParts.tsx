// What a post can hold beside its words: the post it quotes, and a poll.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { ring } from "@/app/layout/app-classes";
import { errorMessage } from "@/features/account/helpers";
import { Avatar, Button, FormAlert, Icon, Img } from "@/ui";
import { postedAgo, timeLeft } from "./format";
import { useVote } from "./mutations";
import type { Poll, QuotedPost } from "./queries";
import { opening, piecesOf, shortLink } from "./text";

/** A quoted post's words as they read in one, its links short; the card is the one link. */
const brief = (body: string) => {
  const start = opening(body, QUOTE_CHARS, 5);
  return piecesOf(start ? `${start}…` : body).map((p) => (p.kind === "link" ? shortLink(p.text) : p.text)).join("");
};

/** A quoted post's opening: enough to know it by. */
const QUOTE_CHARS = 240;

/** The post another one stands on. The whole card leads to it; in the composer (`still`) it is only looked at. */
export function QuoteCard({ post, still }: { post: QuotedPost | null; still?: boolean }) {
  if (!post) return <p className="air-quote air-quote--gone">The quoted post isn’t here any more.</p>;
  const words = post.article ? post.article.title : post.body;
  const inside = (
    <>
      <span className="air-quote-h"><Avatar name={post.author.name} src={post.author.image} size="sm" /><b>{post.author.name}</b><span>· {postedAgo(post.createdAt)}</span></span>
      {words && <span className="air-quote-b">{brief(words)}</span>}
      {post.poll && <span className="air-quote-note"><Icon name="chart-no-axes-column" />Poll</span>}
      {post.photos.length > 0 && <span className="air-quote-photos">{post.photos.map((p) => <Img key={p.url} src={p.url} alt={p.alt} loading="lazy" decoding="async" />)}</span>}
    </>
  );
  return still ? <div className="air-quote">{inside}</div>
    : <Link to="/feed" search={{ post: post.id }} className={cn("air-quote", ring)} aria-label={`The post it quotes, from ${post.author.name}: ${words || "photos"}`}>{inside}</Link>;
}

/** The choices to press until she has voted; then, or once it closes, or on her own poll, how it stands. */
export function PollView({ postId, poll }: { postId: string; poll: Poll }) {
  const vote = useVote(postId);
  const box = React.useRef<HTMLDivElement>(null);
  const { votes, total } = poll;
  const top = votes ? Math.max(...votes) : 0;
  return (
    <div ref={box} tabIndex={-1} role="group" aria-label="Poll" className="air-poll">
      {votes ? (
        <ul>
          {poll.choices.map((choice, i) => {
            const share = total ? Math.round((votes[i] / total) * 100) : 0;
            return (
              <li key={choice} data-top={(votes[i] === top && top > 0) || undefined} ref={(el) => { el?.style.setProperty("--share", `${share}%`); }}>
                <span className="air-poll-c">{choice}{poll.voted === i && <><Icon name="check" /><span className="sr-only"> (your vote)</span></>}</span>
                <span className="air-poll-n">{share}%</span>
              </li>
            );
          })}
        </ul>
      ) : poll.choices.map((choice, i) => (
        <Button key={choice} variant="outline" className="air-poll-pick" busy={vote.isPending && vote.variables === i} disabled={vote.isPending && vote.variables !== i}
          onClick={() => vote.mutate(i, { onSuccess: () => box.current?.focus({ preventScroll: true }) })}>{choice}</Button>
      ))}
      <p className="air-poll-note">{total} {total === 1 ? "vote" : "votes"} · {poll.closed ? "Final results" : timeLeft(poll.closes)}</p>
      {vote.isError && <FormAlert>{errorMessage(vote.error)}</FormAlert>}
    </div>
  );
}
