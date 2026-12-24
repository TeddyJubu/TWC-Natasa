// The bell (TWCN-19, PR 2; docs/agents/notifications.md), in the member header (AirShell) and the admin top bar
// (AppShell's TopBar): how many are unread on the button, and her newest notifications in a popover, each a fixed line
// that leads to where it happened. Opening one marks it read; "Mark all read" does the rest.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { Count, Popover, PopoverPanel, PopoverTrigger, TextButton } from "@/ui";
import { ring } from "@/app/layout/app-classes";
import { Icon } from "@/app/layout/icons";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { bellQuery, useMarkBellRead } from "./queries";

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
  const unread = bell.data?.unread ?? 0;
  const items = bell.data?.items ?? [];
  const close = () => setOpen(false);
  // "Mark all read" leaves once nothing is unread: focus goes to the panel's heading (MEM-1).
  const land = useFocusLanding();
  const heading = React.useRef<HTMLHeadingElement>(null);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} className={cn("air-bell", ring, className)}>
        <Icon name="bell" className="size-5" />
        <Count value={unread} size="sm" className="air-bell-count" />
      </PopoverTrigger>
      <PopoverPanel className="air-bell-panel">
        <div className="air-bell-head">
          <h2 ref={heading} tabIndex={-1} className={cn("text-sm font-semibold", ring)}>Notifications</h2>
          {unread > 0 && (
            <TextButton
              look="quiet" disabled={mark.isPending} className={cn("text-sm", ring)}
              onClick={() => mark.mutate({ all: true }, { onSuccess: () => land(() => heading.current) })}
            >
              Mark all read
            </TextButton>
          )}
        </div>
        {bell.isError && !bell.data ? <p role="alert" className="air-bell-note">We couldn’t load your notifications.</p>
          : !bell.data ? <p role="status" className="air-bell-note">Loading…</p>
          : items.length === 0 ? <p className="air-bell-note">Nothing yet. We’ll put news for you here.</p>
          : (
            <ul>
              {items.map((n) => (
                <li key={n.id}>
                  <Link
                    {...(target(n.link) as { to: "/" })}
                    data-unread={n.read ? undefined : ""}
                    onClick={() => { if (!n.read) mark.mutate({ ids: [n.id] }); close(); again(n.link); }}
                    // Inset, so the list's scroll box doesn't clip it (MEM-2).
                    className={cn(ring, "focus-visible:-outline-offset-2")}
                  >
                    <span>{n.text}{!n.read && <span className="sr-only"> (unread)</span>}</span>
                    <time dateTime={new Date(n.at).toISOString()}>{when(n.at)}</time>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        <Link to="/account/notifications" onClick={close} className={cn("air-bell-foot", ring)}>Notification settings</Link>
      </PopoverPanel>
    </Popover>
  );
}
