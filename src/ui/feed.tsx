// Feed: short pieces of news as cards, newest first, each a link to where it happened (the bell's). A card that has just
// come lands on the list and its tile acts out what kind of news it is, once. Look and motion: feed.css.
import * as React from "react";
import { Link, type LinkComponent } from "@tanstack/react-router";
import { cn } from "@/index";
import { Icon, type IconName } from "./icon";

/** The colour of a card's tile while it is unread; `ink` and `wine` carry a white mark, the rest an ink one. */
export type FeedTone = "blush" | "lilac" | "sky" | "butter" | "lime" | "ink" | "wine";
/** What the tile does as its card lands: dots type, a leaf turns, a card slides in, a mark beats, spins or drops into place. */
export type FeedAct = "type" | "turn" | "slide" | "beat" | "spin" | "drop";

/** The list. When a card comes in at its top while she looks, the ones under it slide down to their new places. */
export function Feed({ className, children, ...rest }: React.ComponentProps<"ul">) {
  const list = React.useRef<HTMLUListElement>(null);
  const places = React.useRef(new Map<Element, number>());
  React.useLayoutEffect(() => {
    const ul = list.current;
    if (!ul) return;
    const before = places.current;
    const now = new Map(Array.from(ul.children, (li) => [li, (li as HTMLElement).offsetTop] as const));
    places.current = now;
    // Scrolled down, the browser holds what she is reading where it is; and jsdom animates nothing.
    if (ul.scrollTop > 0 || typeof ul.animate !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const [li, top] of now) {
      const by = (before.get(li) ?? top) - top;
      if (by < 0) li.animate([{ translate: `0 ${by}px` }, { translate: "0 0" }], { duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    }
  });
  return <ul {...rest} ref={list} className={cn("ui-feed", className)}>{children}</ul>;
}

type FeedCardLook = {
  icon: IconName;
  tone: FeedTone;
  act: FeedAct;
  /** What kind of news it is, in small capitals over it. */
  label: string;
  /** When it came, as `time` says it. */
  time: React.ReactNode;
  unread?: boolean;
  /** It has just come: it lands, and its tile acts. */
  landing?: boolean;
  className?: string;
  /** The news, in a sentence. */
  children: React.ReactNode;
};
/** One piece of news: the whole card is the link. Typed as the router's `Link`. */
export const FeedCard = (({ icon, tone, act, label, time, unread, landing, className, children, ...rest }: FeedCardLook & Record<string, unknown>) => (
  <li className="ui-feed__item">
    <Link
      {...(rest as React.ComponentProps<typeof Link>)}
      data-unread={unread ? "" : undefined} data-landing={landing ? "" : undefined} data-tone={tone} data-act={act}
      className={cn("ui-feed__card", className)}
    >
      <span aria-hidden className="ui-feed__tile">
        <Icon name={icon} />
        {act === "type" && <span className="ui-feed__dots"><i /><i /><i /></span>}
      </span>
      <span className="ui-feed__words">
        <span className="ui-feed__label">{label}</span>{" "}
        <span className="ui-feed__news">{children}{unread && <span className="sr-only"> (unread)</span>}</span>{" "}
        <span className="ui-feed__time">{time}</span>
      </span>
    </Link>
  </li>
)) as unknown as LinkComponent<(props: FeedCardLook & Omit<React.ComponentProps<"a">, "children">) => React.ReactNode>;
