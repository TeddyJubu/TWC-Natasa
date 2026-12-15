// The weekly question, on the feed and on /account, with fictional answers (src/showcase/community-fixtures.ts). Each
// state reads its own seeded question; an answer stops at Seeded, so Answer shows its busy state, then the refusal.
import type * as React from "react";
import { ProfileLinks } from "@/features/feed/profile-links";
import { WeeklyFeedItem, WeeklySection } from "@/features/weekly/WeeklyQuestion";
import type { WeeklyQuestion } from "@/features/weekly/weekly";
import { weeklyQuestions } from "@/showcase/community-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const On = ({ q, email = false, children }: { q: WeeklyQuestion | null; email?: boolean; children: React.ReactNode }) => (
  <Seeded data={[[["weekly", "question"], q], [["weekly", "email"], { offered: email, on: true }]]}>
    <ProfileLinks.Provider value>{children}</ProfileLinks.Provider>
  </Seeded>
);
const wide = "w-full max-w-[640px] [&>article]:w-full";

const entry: Entry = {
  id: "weekly-question", name: "Weekly question", group: "Members", source: "src/features/weekly/WeeklyQuestion.tsx",
  use: "This week’s question: at the top of /feed with the answers she may see, and as its own card on /account with her Monday email.",
  render: () => (
    <>
      <Stage title="On the feed" on="app" className="flex-col">
        <State name="a short answer to give" className={wide}><On q={weeklyQuestions.open}><WeeklyFeedItem /></On></State>
        <State name="answered: Change or Take it back" className={wide}><On q={weeklyQuestions.answered}><WeeklyFeedItem /></On></State>
        <State name="the admin’s choices, one picked" className={wide}><On q={weeklyQuestions.choices}><WeeklyFeedItem /></On></State>
        <State name="the Guest tier: reads, can’t answer" className={wide}><On q={weeklyQuestions.guest}><WeeklyFeedItem /></On></State>
        <State name="an admin: may remove an answer" className={wide}><On q={weeklyQuestions.admin}><WeeklyFeedItem /></On></State>
      </Stage>
      <Stage title="On /account" on="app" className="flex-col">
        <State name="her card, with the Monday email" className="w-full items-stretch max-w-[720px]"><On q={weeklyQuestions.answered} email><WeeklySection /></On></State>
        <State name="no question this week" className="w-full items-stretch max-w-[720px]"><On q={null}><WeeklySection /></On></State>
      </Stage>
    </>
  ),
};
export default entry;
