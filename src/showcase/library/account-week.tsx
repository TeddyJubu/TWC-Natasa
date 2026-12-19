import { ClientOnly } from "@tanstack/react-router";
import { WeekStrip } from "@/features/account/WeekStrip";
import { accountLexicon, accountProfiles, accountSeeds } from "@/showcase/account-fixtures";
import { Seeded, type Seed } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";

const now = new Date("2026-12-16T15:00:00Z");
const quiet: Seed[] = accountSeeds.map(([key, data]) => (key[0] === "events" ? [key, []] : key[0] === "viewer" ? [key, { signedIn: true, member: true, admin: false, secondFactor: "set-up" }] : [key, data]));
const Week = () => <WeekStrip userId="acct-full" profile={accountProfiles.full} lexicon={accountLexicon} now={now} />;

const entry: Entry = {
  id: "account-week", name: "This week", group: "Members", source: "src/features/account/WeekStrip.tsx",
  use: "Her week, Monday to Sunday: today with the one thing worth doing, the days that have an event with it and her answer, what comes after, and three counts of what waits on her.",
  render: () => (
    <ClientOnly>
      <Seeded data={accountSeeds}><Stage title="With events, one she is going to" on="app" className="block"><Week /></Stage></Seeded>
      <Seeded data={quiet}><Stage title="No events, and her sign-in has a step left" on="app" className="block"><Week /></Stage></Seeded>
    </ClientOnly>
  ),
};
export default entry;
