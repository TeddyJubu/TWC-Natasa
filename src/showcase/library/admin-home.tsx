import { AdminHome } from "@/features/admin/home/AdminHome";
import { HOME_EVENTS } from "@/features/admin/home/Week";
import { adminCalEventsQuery } from "@/features/cal/queries";
import { adminActivity, adminCounts, adminHomeNew, adminSeeds } from "@/showcase/admin-fixtures";
import { ADMIN_LIST } from "@/showcase/events-fixtures";
import { Seeded, type Seed } from "@/showcase/Seeded";
import { NothingLeaves } from "@/showcase/events-kit";
import { Stage, type Entry } from "@/showcase/library-kit";

const events = (list: typeof ADMIN_LIST): Seed => [adminCalEventsQuery(HOME_EVENTS).queryKey, { events: list, total: list.length, categories: [] }];
const replace = (over: Seed[]): Seed[] => [...adminSeeds.filter(([key]) => !over.some(([k]) => JSON.stringify(k) === JSON.stringify(key))), ...over];

const entry: Entry = {
  id: "admin-home", name: "Admin home", group: "Admin", source: "src/features/admin/home/AdminHome.tsx",
  use: "/admin: the whole club on one page, what waits on a decision first. Every part reads its own data.",
  render: () => (
    <NothingLeaves>
      <Seeded data={[...adminSeeds, events(ADMIN_LIST)]}><Stage title="Home" on="app" className="block"><AdminHome /></Stage></Seeded>
      <Seeded data={replace([
        [["admin", "home"], adminHomeNew], [["admin", "inbox"], []], [["admin", "applications"], []], [["admin", "reviews"], []], [["admin", "bookings"], []], [["zoom", "admin"], []],
        [["admin", "counts"], { ...adminCounts, inbox: 0, applications: 0, reviews: 0, bookings: 0, zoom: 0 }],
        [["admin", "actions", "activity", { query: "", pages: 1 }], { ...adminActivity, entries: [], more: false }], events([]),
      ])}><Stage title="Nothing waiting, nothing yet" on="app" className="block"><AdminHome /></Stage></Seeded>
    </NothingLeaves>
  ),
};
export default entry;
