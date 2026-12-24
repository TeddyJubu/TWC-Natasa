import * as React from "react";
import { Button, Feed, FeedCard, type FeedAct, type FeedTone, type IconName } from "@/ui";
import { NotificationBell } from "@/features/notifications/Bell";
import { bellView } from "@/showcase/account-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const NEWS: { icon: IconName; tone: FeedTone; act: FeedAct; label: string; time: string; text: string }[] = [
  { icon: "message-circle", tone: "blush", act: "type", label: "Someone wrote to you", time: "just now", text: "You have a new message through your profile." },
  { icon: "calendar-days", tone: "sky", act: "turn", label: "Events", time: "4 minutes ago", text: "An event you said you’d come to has new details." },
  { icon: "credit-card", tone: "butter", act: "slide", label: "Payments and tickets", time: "2 hours ago", text: "Your ticket is confirmed." },
  { icon: "heart", tone: "lilac", act: "beat", label: "Replies", time: "yesterday", text: "Someone loved your post." },
  { icon: "star", tone: "lime", act: "spin", label: "Community", time: "2 days ago", text: "This week’s Lexicon question is up." },
  { icon: "inbox", tone: "ink", act: "drop", label: "Needs a decision", time: "3 days ago", text: "A new application is waiting." },
  { icon: "circle-alert", tone: "wine", act: "beat", label: "Money problems", time: "Dec 9", text: "A payment needs an admin. The club inbox has the details." },
];

function Cards({ unread, landing }: { unread?: boolean; landing?: boolean }) {
  return (
    <Feed className="w-[min(100%,376px)]">
      {NEWS.map(({ text, ...n }) => <FeedCard key={text} to="/components" {...n} unread={unread} landing={landing}>{text}</FeedCard>)}
    </Feed>
  );
}

/** Unread cards, landing again at each press; at rest until the first. */
function Landing() {
  const [times, setTimes] = React.useState(0);
  return (
    <div className="flex w-full flex-col items-start gap-4">
      <Button size="compact" onClick={() => setTimes(times + 1)}>Let them land</Button>
      <Cards key={times} unread landing={times > 0} />
    </div>
  );
}

/** One more at the top at each press: the ones under it slide down to make room. */
function Arriving() {
  const [more, setMore] = React.useState(0);
  const cards = [...Array(more).keys()].reverse();
  return (
    <div className="flex w-full flex-col items-start gap-4">
      <Button size="compact" onClick={() => setMore(more + 1)}>One comes in</Button>
      <Feed className="w-[min(100%,376px)]">
        {cards.map((i) => { const { text, ...n } = NEWS[i % NEWS.length]!; return <FeedCard key={i} to="/components" {...n} unread landing>{text}</FeedCard>; })}
        {NEWS.slice(1, 3).map(({ text, ...n }) => <FeedCard key={text} to="/components" {...n}>{text}</FeedCard>)}
      </Feed>
    </div>
  );
}

const entry: Entry = {
  id: "feed", name: "Feed", group: "Display", source: "src/ui/feed.tsx",
  use: "Short pieces of news, newest first, each a card that leads to where it happened: the bell’s panel. A new one lands and its tile acts out its news once.",
  render: () => (
    <>
      <Stage title="The bell, with news waiting, and with none" on="app" className="min-h-[640px]">
        <State name="three unread"><Seeded data={[[["notifications", "bell"], bellView]]}><NotificationBell /></Seeded></State>
        <State name="nothing yet"><Seeded data={[[["notifications", "bell"], { unread: 0, items: [] }]]}><NotificationBell /></Seeded></State>
      </Stage>
      <Stage title="Every kind of news" on="app">
        <State name="unread" className="w-full max-w-[376px]"><Landing /></State>
        <State name="coming in" className="w-full max-w-[376px]"><Arriving /></State>
        <State name="read" className="w-full max-w-[376px]"><Cards /></State>
      </Stage>
    </>
  ),
};
export default entry;
