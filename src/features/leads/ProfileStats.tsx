// Her profile stats (SYE-78; the Lexicon spec §8 Extras "profile views and clicks", Tiers §2 "profile stats"): views
// of her page by members and lead-form messages, by week, for her eyes only. Counts, never who. Self-contained: it reads
// her own stats from the session and renders nothing on a tier without them.
import { useQuery } from "@tanstack/react-query";
import { InlineError } from "@/app/layout/app-ui";
import { profileStatsQuery } from "./queries";

const week = (monday: string) => new Date(`${monday}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export function ProfileStats({ userId }: { userId: string }) {
  const state = useQuery(profileStatsQuery(userId));
  if (state.isPending) return <p className="text-sm text-app-muted">Loading your profile stats…</p>;
  if (state.isError) return <InlineError message="We couldn’t load your profile stats." onRetry={() => void state.refetch()} />;
  const stats = state.data;
  if (!stats.open) return null;
  const total = stats.weeks.reduce((n, w) => ({ views: n.views + w.views, leads: n.leads + w.leads }), { views: 0, leads: 0 });
  return (
    <section aria-labelledby="profile-stats-h" className="grid gap-3">
      <h3 id="profile-stats-h" className="air-lbl">Your profile, last {stats.weeks.length} weeks</h3>
      <p className="text-sm">
        <b>{total.views}</b> {total.views === 1 ? "view" : "views"} by members · <b>{total.leads}</b> {total.leads === 1 ? "message" : "messages"}
      </p>
      <table className="w-full max-w-md text-sm">
        <caption className="sr-only">Views of your profile by members, and messages, by week</caption>
        <thead>
          <tr className="text-left text-app-muted"><th scope="col" className="py-1 font-normal">Week of</th><th scope="col" className="py-1 text-right font-normal">Views</th><th scope="col" className="py-1 text-right font-normal">Messages</th></tr>
        </thead>
        <tbody>
          {stats.weeks.map((w) => (
            <tr key={w.week} className="border-t border-ink/10">
              <th scope="row" className="py-1 text-left font-normal">{week(w.week)}</th>
              <td className="py-1 text-right tabular-nums">{w.views}</td>
              <td className="py-1 text-right tabular-nums">{w.leads}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-app-muted">A member’s visit counts once a day; your own, an admin’s and a guest’s never do. Nobody’s name is kept.</p>
    </section>
  );
}
