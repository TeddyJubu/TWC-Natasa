// Her Guestbook on /account and the profile's Guestbook tab, with fictional notes (src/showcase/community-fixtures.ts,
// feature-fixtures.ts). Decisions stop at Seeded: a pressed Approve shows its busy state, then the refusal.
import { GuestbookSection } from "@/features/guestbook/GuestbookSection";
import { GuestbookTab } from "@/features/guestbook/GuestbookTab";
import { guestbookViews } from "@/showcase/feature-fixtures";
import { ownGuestbooks } from "@/showcase/community-fixtures";
import { Seeded, type Seed } from "@/showcase/Seeded";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const seeds: Seed[] = [
  [["guestbook", "own", "full"], ownGuestbooks.full],
  [["guestbook", "own", "empty"], ownGuestbooks.empty],
  ...(["reader", "pending", "admin", "empty"] as const).map((k) => [["guestbook", "profile", k], guestbookViews[k]] as const),
];

const entry: Entry = {
  id: "guestbook", name: "Guestbook", group: "Members", source: "src/features/guestbook/GuestbookTab.tsx",
  use: "Notes members leave on each other’s pages: the tab on her profile (read, write, delete her own) and her card on /account, where she approves them.",
  render: () => (
    <Seeded data={seeds}>
      <Stage title="On /account" on="app" className="flex-col">
        <State name="waiting, shown and declined" className="w-full items-stretch max-w-[720px]"><GuestbookSection userId="full" approved applied /></State>
        <State name="no notes yet" className="w-full items-stretch max-w-[720px]"><GuestbookSection userId="empty" approved applied /></State>
      </Stage>
      <Stage title="Guestbook tab, on her profile" on="app" className="flex-col">
        <State name="a member who may write" className="w-full items-stretch max-w-[640px]"><GuestbookTab slug="reader" name="Ines" /></State>
        <State name="her own note, waiting" className="w-full items-stretch max-w-[640px]"><GuestbookTab slug="pending" name="Ines" /></State>
        <State name="an admin" className="w-full items-stretch max-w-[640px]"><GuestbookTab slug="admin" name="Ines" /></State>
        <State name="no notes yet" className="w-full items-stretch max-w-[640px]"><GuestbookTab slug="empty" name="Ines" /></State>
      </Stage>
    </Seeded>
  ),
};
export default entry;
