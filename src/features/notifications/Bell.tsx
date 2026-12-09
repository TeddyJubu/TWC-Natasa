// The bell (TWCN-19, PR 2; docs/agents/notifications.md), in the member header (AirShell) and the admin top bar
// (AppShell's TopBar): how many are unread on the button, and her newest notifications in a popover, each a fixed line
// that leads to where it happened. Opening one marks it read; "Mark all read" does the rest.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { cn } from "@/index";
import { ring } from "@/app/layout/app-classes";
import { Icon } from "@/app/layout/icons";
import { bellQuery, useMarkBellRead } from "./queries";

const when = (at: number) => new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(at);

/** A stored link (a path on this site) as the router takes it: its path, its search and its hash. */
const target = (link: string) => {
  const url = new URL(link, "https://twc.invalid");
  const search = Object.fromEntries(url.searchParams);
  return { to: url.pathname, ...(Object.keys(search).length ? { search } : {}), hash: url.hash ? url.hash.slice(1) : undefined };
};

export function NotificationBell({ className }: { className?: string }) {
  const [open, setOpen] = React.useState(false);
  const bell = useQuery(bellQuery);
  const mark = useMarkBellRead();
  const unread = bell.data?.unread ?? 0;
  const items = bell.data?.items ?? [];
  const close = () => setOpen(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} className={cn("air-bell", ring, className)}>
        <Icon name="bell" className="size-5" />
        {unread > 0 && <span aria-hidden className="air-bell-count">{unread > 99 ? "99+" : unread}</span>}
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" sideOffset={8} className="air-bell-panel">
        <div className="air-bell-head">
          <h2 className="text-sm font-semibold">Notifications</h2>
          {unread > 0 && (
            <button type="button" disabled={mark.isPending} onClick={() => mark.mutate({ all: true })} className={cn("twc-link text-sm", ring)}>Mark all read</button>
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
                    onClick={() => { if (!n.read) mark.mutate({ ids: [n.id] }); close(); }}
                    className={ring}
                  >
                    <span>{n.text}{!n.read && <span className="sr-only"> (unread)</span>}</span>
                    <time dateTime={new Date(n.at).toISOString()}>{when(n.at)}</time>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        <Link to="/account/notifications" onClick={close} className={cn("air-bell-foot", ring)}>Choose what you’re told</Link>
      </PopoverContent>
    </Popover>
  );
}
