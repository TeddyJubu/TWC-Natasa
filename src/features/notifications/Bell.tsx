// The bell (TWCN-19, PR 2; docs/agents/notifications.md), in the member header (AirShell) and the admin top bar
// (AppShell's TopBar): how many are unread on the button, and her newest notifications in a popover, a card each with a
// fixed line, leading to where it happened. Opening one marks it read; "Mark all read" does the rest. One that comes
// while she is on the page swings the bell and is read out; the unread ones she hasn't seen land as the panel opens.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { Count, Feed, FeedCard, Popover, PopoverPanel, PopoverTrigger, TextButton, type FeedAct, type FeedTone, type IconName } from "@/ui";
import { ring } from "@/app/layout/app-classes";
import { Icon } from "@/app/layout/icons";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { ago, useNow } from "@/features/admin/home/start-now";
import type { Group } from "./catalogue";
import { bellQuery, useMarkBellRead } from "./queries";

/** Each group's tile. An admin's alerts are ink, as the Admin flag is, and money that needs her is wine. */
const TILES: Record<Group, { icon: IconName; tone: FeedTone; act: FeedAct }> = {
  security: { icon: "lock", tone: "butter", act: "drop" },
  decisions: { icon: "badge-check", tone: "lime", act: "spin" },
  payments: { icon: "credit-card", tone: "butter", act: "slide" },
  messages: { icon: "message-circle", tone: "blush", act: "type" },
  replies: { icon: "heart", tone: "lilac", act: "beat" },
  events: { icon: "calendar-days", tone: "sky", act: "turn" },
  community: { icon: "star", tone: "lime", act: "spin" },
  admin_decisions: { icon: "inbox", tone: "ink", act: "drop" },
  admin_messages: { icon: "mail", tone: "ink", act: "drop" },
  admin_money: { icon: "circle-alert", tone: "wine", act: "beat" },
  admin_system: { icon: "zap", tone: "wine", act: "beat" },
  admin_summary: { icon: "newspaper", tone: "ink", act: "drop" },
};

const when = (at: number) => new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(at);

/** A stored link (a path on this site) as the router takes it: its path, its search and its hash. */
const target = (link: string) => {
  const url = new URL(link, "https://twc.invalid");
  const search = Object.fromEntries(url.searchParams);
  return { to: url.pathname, ...(Object.keys(search).length ? { search } : {}), hash: url.hash ? url.hash.slice(1) : undefined };
};

/** A link to the section already in the address moves nothing by itself: she has scrolled away, so the page goes back to it. */
const again = (link: string) => {
  const { pathname, search, hash } = window.location;
  if (hash && link === pathname + search + hash) document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView?.({ block: "start" });
};

export function NotificationBell({ className }: { className?: string }) {
  const [open, setOpen] = React.useState(false);
  const bell = useQuery(bellQuery);
  const mark = useMarkBellRead();
  const now = useNow();
  const unread = bell.data?.unread ?? 0;
  const items = bell.data?.items ?? [];
  // The newest unread one. `latest` is the last one this page knew of: a newer one has come while she is here.
  const newest = items.reduce((at, n) => (n.read ? at : Math.max(at, n.at)), 0);
  const [latest, setLatest] = React.useState<number | null>(null);
  const [came, setCame] = React.useState(0);
  if (!bell.data) {
    if (latest !== null) setLatest(null); // signed out, or another account: hers starts afresh
  } else if (latest === null || newest > latest) {
    setLatest(newest);
    if (latest !== null) setCame(came + 1);
  }
  // What she had seen when the panel last closed: anything unread since lands as it opens.
  const [seen, setSeen] = React.useState(0);
  const change = (next: boolean) => {
    if (!next) setSeen(Math.max(seen, newest));
    setOpen(next);
  };
  // "Mark all read" leaves once nothing is unread: focus goes to the panel's heading (MEM-1).
  const land = useFocusLanding();
  const heading = React.useRef<HTMLHeadingElement>(null);
  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} className={cn("air-bell", ring, className)}>
        <span key={came} className={came ? "air-bell-swing" : undefined}><Icon name="bell" className="size-5" /></span>
        <Count value={unread} size="sm" className="air-bell-count" />
      </PopoverTrigger>
      <span aria-live="polite" className="sr-only">{came > 0 && unread > 0 && `New notification, ${unread} unread: ${items.find((n) => !n.read)?.text ?? ""}`}</span>
      <PopoverPanel className="air-bell-panel">
        <div className="air-bell-head">
          <h2 ref={heading} tabIndex={-1} className={ring}>Notifications</h2>
          <Count value={unread} />
          {unread > 0 && (
            <TextButton
              look="quiet" disabled={mark.isPending} className={cn("text-sm", ring)}
              onClick={() => mark.mutate({ all: true }, { onSuccess: () => land(() => heading.current) })}
            >
              Mark all read
            </TextButton>
          )}
        </div>
        {mark.isError && "all" in mark.variables && unread > 0 && <p role="alert" className="air-bell-note">We couldn’t mark them read. Please try again.</p>}
        {bell.isError && !bell.data ? <p role="alert" className="air-bell-note">We couldn’t load your notifications.</p>
          : !bell.data ? <p role="status" className="air-bell-note">Loading…</p>
          : items.length === 0 ? <p className="air-bell-note"><strong>Nothing yet.</strong> We’ll put news for you here.</p>
          : (
            <Feed>
              {items.map((n) => (
                <FeedCard
                  key={n.id}
                  {...(target(n.link) as { to: "/" })}
                  {...TILES[n.group]}
                  label={n.label}
                  time={<time dateTime={new Date(n.at).toISOString()} title={when(n.at)}>{now === null ? when(n.at) : ago(new Date(n.at).toISOString(), now)}</time>}
                  unread={!n.read}
                  landing={!n.read && n.at > seen}
                  onClick={() => { if (!n.read) mark.mutate({ ids: [n.id] }); change(false); again(n.link); }}
                >
                  {n.text}
                </FeedCard>
              ))}
            </Feed>
          )}
        <Link to="/account/notifications" onClick={() => change(false)} className={cn("air-bell-foot", ring)}>Notification settings</Link>
      </PopoverPanel>
    </Popover>
  );
}
