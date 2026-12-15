import * as React from "react";
import { AppShell, AreaTabs, TopBar } from "@/app/layout/AppShell";
import { Seeded } from "@/showcase/Seeded";
import { NothingLeaves } from "@/showcase/events-kit";
import { SideLink, SideNav } from "@/ui";
import { adminCountsQuery } from "@/features/admin/queries";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const counts = { inbox: 3, applications: 12, reviews: 1, bookings: 0, zoom: 2, mail: true };

/** The sidebar's rows on their own: a press moves the bar, and the number beside Inbox changes. */
function Rows() {
  const [at, setAt] = React.useState("Home");
  const [n, setN] = React.useState(3);
  return (
    <div className="w-64">
      <SideNav className="border-t border-ink">
        {([["house", "Home"], ["inbox", "Inbox"], ["users", "People"], ["calendar-days", "Events"]] as const).map(([icon, label]) => (
          <SideLink key={label} to="/about" icon={icon} label={label} current={at === label} badge={label === "Inbox" ? n : undefined}
            onClick={(e) => { e.preventDefault(); setAt(label); }} />
        ))}
      </SideNav>
      <button type="button" className="twc-link twc-hit mt-3 text-sm" onClick={() => setN(n + 1)}>One more in the inbox</button>
    </div>
  );
}

const entry: Entry = {
  id: "admin-shell", name: "Admin frame, SideNav", group: "Navigation", source: "src/app/layout/AppShell.tsx",
  use: "Round every admin page: the sidebar (a drawer below lg), the page’s title, and an area’s pages as tabs.",
  render: () => (
    <>
      <Stage title="SideNav, SideLink" on="app"><State name="press a row"><Rows /></State></Stage>
      <Stage title="The frame, on Applications" on="app" className="block p-0 sm:p-0">
        <NothingLeaves><Seeded data={[[adminCountsQuery.queryKey, counts]]}>
          <AppShell page="/admin/applications" who={{ name: "Ada Example" }}>
            <TopBar title="Applications" /><div className="px-5 pt-5 sm:px-8"><AreaTabs page="/admin/applications" /><p className="py-10">The page.</p></div>
          </AppShell>
        </Seeded></NothingLeaves>
      </Stage>
    </>
  ),
};
export default entry;
