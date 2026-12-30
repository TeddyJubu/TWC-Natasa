// A member's words on the feed: plain text, with her web addresses, #tags and the members she named drawn as links
// (text.ts reads them); `plain`, on a public post's page, leaves the tags and names as words, since both lead into the
// members' site. A long post opens on its first lines. Nothing she wrote is ever read as HTML.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { ring } from "@/app/layout/app-classes";
import { TextButton } from "@/ui";
import { opening, piecesOf, shortLink, type Mention } from "./text";

/** Longer than this, a post is something to read and not something said: smaller words, easier lines. */
const LONG = 280;

export function FeedText({ body, mentions, whole, plain, className }: { plain?: boolean; body: string; mentions?: Mention[]; /** Never folded: the post she opened, a reply. */ whole?: boolean; className?: string }) {
  const [open, setOpen] = React.useState(false);
  const start = whole || open ? null : opening(body);
  const words = React.useMemo(() => piecesOf(start ?? body, mentions), [start, body, mentions]);
  const text = React.useRef<HTMLParagraphElement>(null);
  return (
    <>
      <p ref={text} tabIndex={open ? -1 : undefined} className={cn("air-words", className)} data-long={body.length > LONG || undefined}>
        {words.map((w, i) => {
          if (w.kind === "link") return <a key={i} href={w.href} title={w.href} target="_blank" rel="nofollow ugc noopener noreferrer" className={ring}>{shortLink(w.text)}<span className="sr-only"> (opens in a new tab)</span></a>;
          if (plain) return <React.Fragment key={i}>{w.text}</React.Fragment>;
          if (w.kind === "tag") return <Link key={i} to="/feed" search={{ q: `#${w.tag}` }} className={ring}>{w.text}</Link>;
          if (w.kind === "mention") return w.slug ? <Link key={i} to="/members/$slug" params={{ slug: w.slug }} className={ring}>{w.text}</Link> : <b key={i}>{w.text}</b>;
          return <React.Fragment key={i}>{w.text}</React.Fragment>;
        })}
        {start && "…"}
      </p>
      {/* It goes as the rest comes, so the focus moves to the words. */}
      {start && <TextButton className="air-words-more" onClick={() => { setOpen(true); requestAnimationFrame(() => text.current?.focus({ preventScroll: true })); }}>Show more</TextButton>}
    </>
  );
}
