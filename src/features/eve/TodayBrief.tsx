// The "Today" brief in Eve's empty chat: what waits on the admin, what is coming up and what went wrong, each waiting
// item one tap from being handled. It only draws what the server gave (no model call) and its buttons only send an
// ordinary message asking Eve to look and prepare: nothing is ever prepared or confirmed from here.
import * as React from "react";
import { Button, Loading, TextAnchor, TextButton } from "@/ui";
import { askEve, askLabel, briefIsEmpty, type BriefEvent, type BriefList, type BriefWaiting, type BriefWrong, type TodayBrief as Brief } from "./today";
import { followSiteLink } from "./site-nav";
import "./today.css";

/** A link of the brief's: it moves with the router, as a link in an answer does, so the chat stays. */
const PageLink = ({ href, ...props }: React.ComponentProps<typeof TextAnchor> & { href: string }) => <TextAnchor href={href} {...props} onClick={(event) => followSiteLink(event, href)} />;

/** The brief as the chat holds it: on its way, not readable, or here. */
export type BriefView = { state: "loading" } | { state: "failed" } | { state: "ready"; brief: Brief };

const going = (n: number | null) => (n === null ? "RSVPs elsewhere" : n === 0 ? "No RSVPs yet" : `${n} going`);

/** "See 3 more", to the page that has them all. */
function More({ list, what }: { list: BriefList<unknown>; what: string }) {
  if (list.more <= 0) return null;
  return <p className="eve-brief-more"><PageLink look="tool" href={list.rest}>{`See ${list.more} more`}<span className="sr-only"> {what}</span></PageLink></p>;
}
const Problem = ({ text }: { text?: string }) => (text ? <p className="eve-brief-note">{text}</p> : null);
function Part({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="eve-brief-part">
      <h3>{title}{count ? <span className="eve-brief-count"> {count}</span> : null}</h3>
      {children}
    </section>
  );
}

function WaitingRow({ item, onAsk }: { item: BriefWaiting; onAsk: (message: string) => void }) {
  return (
    <li className="eve-brief-row">
      <div className="eve-brief-line"><strong>{item.name}</strong><span className="eve-brief-when">{item.waited}</span></div>
      <div className="eve-brief-line">
        <span className="eve-brief-what">{[item.what, item.note].filter(Boolean).join(" · ")}</span>
        <span className="eve-brief-acts">
          <PageLink look="tool" href={item.page}>Open<span className="sr-only"> {item.what.toLowerCase()} from {item.name}</span></PageLink>
          <Button variant="outline" size="compact" aria-label={`${askLabel(item.kind)} for ${item.name}`} onClick={() => onAsk(askEve(item))}>{askLabel(item.kind)}</Button>
        </span>
      </div>
    </li>
  );
}

function EventRow({ item }: { item: BriefEvent }) {
  return (
    <li className="eve-brief-row">
      <div className="eve-brief-line"><PageLink look="quiet" href={item.page} className="eve-brief-title">{item.title}</PageLink></div>
      <div className="eve-brief-line"><span className="eve-brief-what">{item.day}, {item.time} · {going(item.going)}</span></div>
    </li>
  );
}

const WrongRow = ({ item }: { item: BriefWrong }) => (
  <li className="eve-brief-row"><div className="eve-brief-line"><PageLink look="quiet" href={item.page}>{item.text}</PageLink></div></li>
);

/** The brief, or a quiet line while it comes or when it can't. The message field never waits on it. */
export function TodayBrief({ view, onAsk, onRetry }: { view: BriefView; onAsk: (message: string) => void; onRetry?: () => void }) {
  if (view.state === "loading") return <Loading className="eve-brief-note">Looking at today…</Loading>;
  if (view.state === "failed") {
    return (
      <p className="eve-brief-note">Today’s list couldn’t be loaded just now, but you can still ask me anything. {onRetry && <TextButton look="tool" onClick={onRetry}>Try again</TextButton>}</p>
    );
  }
  const { waiting, coming, wrong } = view.brief;
  if (briefIsEmpty(view.brief)) return <p className="eve-brief-note">A quiet day: nothing is waiting on you, nothing is coming up this week and nothing has gone wrong.</p>;
  return (
    <div className="eve-today" role="region" aria-label="Today">
      <Part title="Waiting on you" count={waiting.items.length + waiting.more}>
        {waiting.items.length === 0 && !waiting.problem && <p className="eve-brief-note">Nothing is waiting on you.</p>}
        {waiting.items.length > 0 && <ul>{waiting.items.map((item) => <WaitingRow key={`${item.kind}:${item.id}`} item={item} onAsk={onAsk} />)}</ul>}
        <More list={waiting} what="waiting on you" />
        <Problem text={waiting.problem} />
      </Part>
      <Part title="Coming up" count={coming.items.length + coming.more}>
        {coming.items.length === 0 && !coming.problem && <p className="eve-brief-note">No events in the next 7 days.</p>}
        {coming.items.length > 0 && <ul>{coming.items.map((item) => <EventRow key={item.uid} item={item} />)}</ul>}
        <More list={coming} what="events" />
        <Problem text={coming.problem} />
      </Part>
      {(wrong.items.length > 0 || wrong.problem) && (
        <Part title="Went wrong" count={wrong.items.length + wrong.more}>
          {wrong.items.length > 0 && <ul>{wrong.items.map((item, i) => <WrongRow key={i} item={item} />)}</ul>}
          <More list={wrong} what="that went wrong" />
          <Problem text={wrong.problem} />
        </Part>
      )}
    </div>
  );
}
