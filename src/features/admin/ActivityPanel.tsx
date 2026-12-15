// /admin/activity (0007, SYE-68): everything recorded, newest first, one sentence each, searched and paged on the server.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Card } from "@/app/layout/app-ui";
import { cn } from "@/index";
import { QueryGate, ShowMore } from "@/ui";
import { adminActivityQuery } from "./queries";
import { ACTIVITY_MAX_PAGES } from "./activity";
import { formatDateTime } from "./format";
import { Empty } from "./kit";
import { meta, pad } from "./kit-shared";

/**
 * Admins' decisions, notes and neighborhood changes (admin_actions) and every logAudit row (tier, cohort, removals, the
 * site's own jobs). The search waits for a pause in typing and starts again from the first page.
 */
export function ActivityPanel({ query = "" }: { query?: string }) {
  const typed = query.trim().slice(0, 200);
  const [search, setSearch] = React.useState(typed);
  React.useEffect(() => {
    const t = setTimeout(() => setSearch(typed), 250);
    return () => clearTimeout(t);
  }, [typed]);
  const [paged, setPaged] = React.useState({ search, pages: 1 });
  const pages = paged.search === search ? paged.pages : 1;
  const activity = useQuery(adminActivityQuery(search, pages));
  const list = activity.data?.entries ?? [];
  const more = activity.data?.more ?? false;
  const atLimit = pages >= ACTIVITY_MAX_PAGES;
  const count = `${list.length}${more ? "+" : ""} recorded ${list.length === 1 && !more ? "action" : "actions"}`;
  return (
    <Card id="activity" title="Admin activity" subtitle={activity.data ? (search ? `${list.length}${more ? "+" : ""} matching` : count) : "Everything admins and the site have recorded"}>
      <QueryGate query={activity} what="admin activity" rows={5}>
        {list.length === 0 ? <Empty>{search ? "No recorded action matches." : "Nothing recorded yet."}</Empty> : (
          <ol className="flex flex-col">
            {list.map((a) => (
              <li key={a.key} className={cn(pad, "border-b border-app-rule py-3 text-sm break-words text-ink last:border-0")}>
                <span className="font-medium">{a.actor}</span> {a.text}
                <span className={meta}> · <time dateTime={a.at} className="whitespace-nowrap">{formatDateTime(a.at)}</time></span>
              </li>
            ))}
          </ol>
        )}
        {more && (
          <div className={cn(pad, "py-4")}>
            {atLimit
              ? <p className={meta}>The list stops at the newest {list.length}. Search to find an older one.</p>
              : <ShowMore size="compact" busy={activity.isFetching} onClick={() => setPaged({ search, pages: pages + 1 })}>Show older activity</ShowMore>}
          </div>
        )}
      </QueryGate>
    </Card>
  );
}
