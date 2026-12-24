// /admin/newsletter (CRM-093): a read-only list of newsletter_subscribers; the page's search filters it. No Beehiiv write
// from here.
import { useQuery } from "@tanstack/react-query";
import { Card } from "@/app/layout/app-ui";
import { cn } from "@/index";
import { QueryGate } from "@/ui";
import { adminNewsletterQuery } from "./queries";
import { formatDate, matchesSearch, subscriberConsentLabel } from "./format";
import { Empty } from "./kit";
import { meta, pad, shownOf } from "./kit-shared";

export function NewsletterPanel({ query = "" }: { query?: string }) {
  const subs = useQuery(adminNewsletterQuery);
  const all = subs.data ?? [];
  const list = all.filter((s) => matchesSearch(query, [s.email, s.full_name, s.source]));
  return (
    <Card id="newsletter" title="Newsletter" subtitle={subs.data ? `${shownOf(list.length, all.length)}${all.length === 1 ? "1 sign-up" : `${all.length} sign-ups`} · website and imported Beehiiv list` : "Newsletter sign-ups"}>
      <QueryGate query={subs} what="newsletter subscribers" rows={4}>
        {list.length === 0
          ? <Empty>{all.length ? "No subscribers match." : "No newsletter sign-ups yet."}</Empty>
          : list.map((s) => (
            <article key={s.id} className={cn(pad, "border-b border-app-rule py-4 last:border-0")}>
              <h3 className="text-[15px] font-medium break-words text-ink">{s.email}</h3>
              <p className={cn(meta, "mt-1 break-words")}>
                {subscriberConsentLabel(s.consent)}
                {s.source ? ` · ${s.source === "beehiiv" ? "Beehiiv" : "Website"}` : ""}
                {" · "}{formatDate(s.subscribed_at)}
                {s.full_name ? ` · ${s.full_name}` : ""}
              </p>
            </article>
          ))}
      </QueryGate>
    </Card>
  );
}
