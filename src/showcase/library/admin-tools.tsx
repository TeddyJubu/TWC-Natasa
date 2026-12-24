import { HighlightsPanel } from "@/features/highlights/AdminHighlights";
import { GuestWaiverPanel } from "@/features/guest-invites/AdminGuestWaiver";
import { TicketsCard } from "@/features/tickets/AdminTickets";
import { WeeklyQuestionPanel } from "@/features/weekly/AdminWeekly";
import { ZoomHostsPanel } from "@/features/zoom/AdminZooms";
import type { AdminTicket } from "@/features/tickets/tickets.server";
import { adminSeeds } from "@/showcase/admin-fixtures";
import { NothingLeaves } from "@/showcase/events-kit";
import { Seeded, type Seed } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";

const tickets: AdminTicket[] = [
  { id: "t1", name: "Rosa Lind", email: "rosa@example.com", kind: "member", cents: 2500, refundedCents: 0, status: "paid", refundReason: null, paidAt: Date.parse("2026-12-01T15:00:00Z") },
  { id: "t2", name: "Theo Brandt", email: "theo@example.com", kind: "guest", cents: 4000, refundedCents: 0, status: "refunding", refundReason: "cant_come", paidAt: Date.parse("2026-12-02T15:00:00Z") },
  { id: "t3", name: null, email: "guest@example.com", kind: "guest", cents: 4000, refundedCents: 0, status: "refunded", refundReason: "host", paidAt: Date.parse("2026-11-28T15:00:00Z") },
];
const seeds: Seed[] = [...adminSeeds, [["cal", "admin", "tickets", "u-salon"], tickets]];

const entry: Entry = {
  id: "admin-tools", name: "Highlights, weekly question, Zoom hosts, guest waiver, tickets", group: "Admin", source: "src/features/highlights/AdminHighlights.tsx",
  use: "The smaller admin cards: the week’s highlighted member, the weekly question, Zoom host requests, the guest waiver and an event’s paid tickets.",
  render: () => (
    <NothingLeaves><Seeded data={seeds}>
      <Stage title="Highlights" on="app" className="block"><HighlightsPanel /></Stage>
      <Stage title="Weekly question" on="app" className="block"><WeeklyQuestionPanel /></Stage>
      <Stage title="Zoom hosts" on="app" className="block"><ZoomHostsPanel /></Stage>
      <Stage title="Guest waiver" on="app" className="block"><GuestWaiverPanel /></Stage>
      <Stage title="An event’s tickets" on="app" className="block"><TicketsCard uid="u-salon" /></Stage>
    </Seeded></NothingLeaves>
  ),
};
export default entry;
