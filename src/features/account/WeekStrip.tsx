// "This week" on "My profile" (owner's design, 2026-12-19): Monday to Sunday in New York time, today with the one thing
// worth doing, the days that have an event with it, what comes after, and three counts of what waits on her. Every read
// is one a card further down makes too, so nothing is asked twice, and a count that isn't in yet is left out.
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { Icon, TextAnchor, TextLink } from "@/ui";
import { placeName } from "@/app/canvas/program";
import { eventWhen } from "@/features/events/format";
import { eventsQuery, plansQuery, type EventRow } from "@/features/events/queries";
import { ownGuestbookQuery } from "@/features/guestbook/queries";
import type { OwnLexicon } from "@/features/lexicon/prompts";
import { ownMarketQuery } from "@/features/market/queries";
import { introsQuery, viewerQuery, type Profile } from "@/features/members/queries";
import { POINT_LABEL, coverOf, firstOpenPoint, progressOf } from "./star-points";
import { dayOf, name, weekOf, weekRange } from "./week";

export function WeekStrip({ userId, profile, avatar, lexicon, now = new Date() }: {
  userId: string; profile: Profile; avatar?: string; lexicon?: OwnLexicon; now?: Date;
}) {
  const events = useQuery(eventsQuery).data ?? [];
  const plans = useQuery(plansQuery(userId)).data;
  const today = dayOf(now.toISOString());
  const days = weekOf(today);
  const going = (e: EventRow) => plans?.some((p) => p.eventId === e.id && p.status === "GOING") ?? false;
  const waiting = (e: EventRow) => plans?.some((p) => p.eventId === e.id && p.waitlisted && p.status !== "GOING") ?? false;
  const on = (day: string) => events.filter((e) => dayOf(e.starts_at) === day);
  /** The first `n` of them in time order, the ones she goes to or waits for before any other: a full day never hides hers. */
  const shown = (list: EventRow[], n: number) => {
    const mine = list.filter((e) => going(e) || waiting(e));
    const kept = new Set([...mine, ...list.filter((e) => !mine.includes(e))].slice(0, n));
    return list.filter((e) => kept.has(e));
  };
  const later = events.filter((e) => dayOf(e.starts_at) > days[6]!);
  const nextDay = later[0] && dayOf(later[0].starts_at);
  const nextAll = later.filter((e) => dayOf(e.starts_at) === nextDay);
  const next = shown(nextAll, 3);
  return (
    <section aria-labelledby="week-title" className="me-week">
      <div className="me-week__head">
        <h2 id="week-title"><span className="ui-eyebrow">This week</span>{weekRange(days)}</h2>
        <nav aria-label="Shortcuts">
          <TextAnchor look="tool" href="#headshot">Book a headshot session</TextAnchor>
          <TextAnchor look="tool" href="#calendar-feed">Members’ calendar</TextAnchor>
          <TextAnchor look="tool" href="#settings">Account settings</TextAnchor>
        </nav>
      </div>
      <ol className="me-days">
        {days.map((day) => {
          const here = on(day);
          const isToday = day === today;
          return (
            <li key={day} className={cn("me-day", isToday && "me-day--today", here.length > 0 && "me-day--event")} data-empty={(!isToday && here.length === 0) || undefined}>
              <p className="me-day__date">
                <span className="me-mono">{name(day, { weekday: "short" })}</span><b>{name(day, { day: "numeric" })}</b>
                {isToday ? <span className="me-mono me-day__now">Today</span> : here[0] && <span className="me-mono me-day__time">{eventWhen(here[0].starts_at).time}</span>}
              </p>
              {isToday && <ToDo userId={userId} profile={profile} avatar={avatar} lexicon={lexicon} />}
              {shown(here, 2).map((e) => (
                <div key={e.id} className="me-day__ev">
                  <h3><TextLink look="quiet" to="/events/$slug" params={{ slug: e.slug || e.id }}>{e.title}</TextLink></h3>
                  <p><span>{[(isToday || here.length > 1) && eventWhen(e.starts_at).time, placeName(e), e.neighborhood].filter(Boolean).join(" · ")}</span>
                    {going(e) ? <b>✓ Going</b> : waiting(e) ? <b>On the waitlist</b> : <TextAnchor look="quiet" href="#events"><b>RSVP →</b><span className="sr-only"> to {e.title}, under Events</span></TextAnchor>}</p>
                </div>
              ))}
              {here.length > 2 && <More n={here.length - 2} />}
            </li>
          );
        })}
      </ol>
      {nextDay && (
        <div className="me-after">
          <h3><TextAnchor look="quiet" href="#events"><span>Next · {name(nextDay, { weekday: "short" })} {name(nextDay, { day: "numeric" })}</span><Icon name="arrow-right" /></TextAnchor></h3>
          <ul>
            {next.map((e) => (
              <li key={e.id}>
                <span className="me-mono">{eventWhen(e.starts_at).time.replace(":00", "")}</span>
                <div><TextLink look="quiet" to="/events/$slug" params={{ slug: e.slug || e.id }}>{e.title}</TextLink>{going(e) ? <small>✓ You’re going</small> : waiting(e) && <small>You’re on the waitlist</small>}</div>
              </li>
            ))}
          </ul>
          {nextAll.length > 3 && <More n={nextAll.length - 3} />}
        </div>
      )}
      <Counts userId={userId} hood={profile.neighborhood || null} />
    </section>
  );
}

/** A day's events beyond the ones there is room for, under Events with the rest. */
const More = ({ n }: { n: number }) => <TextAnchor look="tool" href="#events">+{n} more<span className="sr-only"> that day, under Events</span></TextAnchor>;

/** The one thing worth doing today: a note waiting for her, or her star. Nothing left, nothing shown. */
function ToDo({ userId, profile, avatar, lexicon }: { userId: string; profile: Profile; avatar?: string; lexicon?: OwnLexicon }) {
  const waiting = useQuery(ownGuestbookQuery(userId)).data?.pending.length ?? 0;
  const point = lexicon && !lexicon.star.full ? firstOpenPoint(lexicon.star) : undefined;
  const left = point && lexicon ? progressOf(point, lexicon, coverOf(profile, avatar)) : undefined;
  const todo = waiting ? { text: `Read ${waiting === 1 ? "a note" : `${waiting} notes`} waiting in your guestbook.`, act: "Read", href: "#guestbook" }
    : point && left ? { text: `${left.of - left.done === 1 ? "One answer lights" : "Answer a question and light"} ${POINT_LABEL[point]}.`, act: "Answer", href: "#profile-star" }
    : null;
  if (!todo) return null;
  return (
    <div className="me-todo">
      <p className="me-mono"><Icon name="star" />To do</p>
      <p>{todo.text}</p>
      <TextAnchor look="tool" href={todo.href}>{todo.act} →<span className="sr-only"> {todo.text}</span></TextAnchor>
    </div>
  );
}

function Counts({ userId, hood }: { userId: string; hood: string | null }) {
  const book = useQuery(ownGuestbookQuery(userId)).data;
  const market = useQuery(ownMarketQuery(userId)).data;
  // On the guest tier other members are locked, so there are no introductions to count, not "0".
  const viewer = useQuery(viewerQuery).data;
  const intros = useQuery({ ...introsQuery(userId, hood), ...(viewer && !viewer.locked?.directory ? {} : { enabled: false }) }).data;
  const near = viewer?.locked?.directory ? undefined : hood ? intros?.filter((m) => m.neighborhood === hood).length : intros?.length;
  const counts = [
    book?.open && { href: "#guestbook", n: String(book.pending.length), label: "Guestbook", note: "to approve" },
    market && market.limit > 0 && { href: "#market", n: `${market.items.length}/${market.limit}`, label: "Market", note: "listings" },
    near !== undefined && { href: "#introductions", n: String(near), label: "Intros", note: hood ? `from ${hood}` : "to meet" },
  ].filter((c) => !!c);
  if (!counts.length) return null;
  return (
    <ul className="me-counts">
      {counts.map((c) => <li key={c.label}><a href={c.href}><b>{c.n}</b><span><span className="me-mono">{c.label}</span><small>{c.note}</small></span></a></li>)}
    </ul>
  );
}
