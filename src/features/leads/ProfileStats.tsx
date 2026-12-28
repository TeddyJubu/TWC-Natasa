// Her profile stats (SYE-78; the Lexicon spec §8 Extras "profile views and clicks", Tiers §2 "profile stats"): views
// of her page by members and lead-form messages, by week, for her eyes only. Counts, never who. Self-contained: it reads
// her own stats from the session and renders nothing on a tier without them.
import { useQuery } from "@tanstack/react-query";
import { InlineError } from "@/app/layout/app-ui";
import { Loading, Table } from "@/ui";
import { profileStatsQuery } from "./queries";

const week = (monday: string) => new Date(`${monday}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export function ProfileStats({ userId }: { userId: string }) {
  const state = useQuery(profileStatsQuery(userId));
  if (state.isPending) return <Loading>Loading your profile stats…</Loading>;
  if (state.isError) return <InlineError message="We couldn’t load your profile stats." error={state.error} onRetry={() => state.refetch()} />;
  const stats = state.data;
  if (!stats.open) return null;
  const total = stats.weeks.reduce((n, w) => ({ views: n.views + w.views, leads: n.leads + w.leads }), { views: 0, leads: 0 });
  return (
    <section aria-labelledby="profile-stats-h" className="grid gap-3">
      <h3 id="profile-stats-h" className="air-lbl">Your profile, last {stats.weeks.length} weeks</h3>
      <p className="text-sm">
        <b>{total.views}</b> {total.views === 1 ? "view" : "views"} by members · <b>{total.leads}</b> {total.leads === 1 ? "message" : "messages"}
      </p>
      <Table dense label="Your profile by week" caption="Views of your profile by members, and messages, by week" className="max-w-md"
        columns={["Week of", { head: "Views", num: true }, { head: "Messages", num: true }]}>
        <tbody>
          {stats.weeks.map((w) => <tr key={w.week}><th scope="row">{week(w.week)}</th><td data-num>{w.views}</td><td data-num>{w.leads}</td></tr>)}
        </tbody>
      </Table>
      <p className="text-xs text-app-muted">A member’s visit counts once a day; your own, an admin’s and a guest’s never do. Nobody’s name is kept.</p>
    </section>
  );
}
