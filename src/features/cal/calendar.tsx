// The month grid. Each event sits on the day it happens in its own time zone, whoever is looking.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { byEventDay, eventKind, gridKinds, kindClass, sharesNeutral } from "./event-state";
import { KindLegend } from "./events-ui";
import { browserTimeZone, dayKey, firstWeekday, formatTime, monthCells, monthKey, shiftMonth } from "./time";
import type { CalEvent } from "./types";
import { useVisitorLocale } from "./locale";
import { ArrowButton, Button } from "@/ui";

const MAX_PILLS = 2;
/** A phone day's bars: as many as its 64px hold, or one fewer and "+N". */
const MAX_BARS = 3;
const utc = (day: string) => Date.parse(`${day}T12:00:00Z`);
const addDays = (day: string, by: number) => new Date(utc(day) + by * 86_400_000).toISOString().slice(0, 10);
const monthTitle = (month: string, locale: string) => new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "long", year: "numeric" }).format(utc(`${month}-15`));

/** What a day says of an event: when it starts, or on a later day of a longer one that it goes on. */
const timeOn = (e: CalEvent, day: string, locale: string) =>
  day > dayKey(e.startTime, e.timeZone) ? "Continues" : formatTime({ iso: e.startTime, timeZone: e.timeZone, locale });

/**
 * A day's event on the grid, one solid line in its kind's colour (`kinds`, from `gridKinds`) as the canvas draws it: its
 * title alone, cut with an ellipsis (twc-public.css). Its time is said, not shown: the link's own text has it for a screen
 * reader and the tooltip for a mouse, and the cards under the grid print it. A category that shares stone is named on the chip.
 */
export function CalendarEventPill({ event, day, locale, tabbable, business, going, kinds }: {
  event: CalEvent; day: string; locale: string; tabbable: boolean; business?: string; going?: boolean; kinds: ReadonlyMap<string, string>;
}) {
  const time = timeOn(event, day, locale);
  const cancelled = event.status === "CANCELLED" ? "Cancelled: " : "";
  const mine = going ? "You’re going: " : "";
  const key = eventKind(event);
  const kind = sharesNeutral(key, kinds) ? ` · ${key}` : "";
  return (
    <Link
      to="/events/$slug" params={{ slug: event.slug }} {...(business ? { search: { business } } : {})} tabIndex={tabbable ? 0 : -1}
      title={`${cancelled}${mine}${time} ${event.title}${kind}`}
      className={cn("twc-e", kindClass(key, kinds), cancelled && "line-through")}
    >
      <span className="sr-only">{cancelled}{mine}{time} </span><span className="twc-e__title">{going && <span aria-hidden>✓ </span>}{event.title}</span>
      {kind && <span className="twc-e__kind">{kind}</span>}
    </Link>
  );
}

export function CalendarDayCell({ day, month, events, locale, today, active, onFocusDay, onMore, business, going, kinds }: {
  day: string; month: string; events: CalEvent[]; locale: string; today: boolean; active: boolean;
  onFocusDay: (day: string) => void; onMore: (day: string) => void; business?: string; going?: ReadonlySet<string>;
  kinds: ReadonlyMap<string, string>;
}) {
  const outside = day.slice(0, 7) !== month;
  const label = new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" }).format(utc(day));
  const count = events.length ? `, ${events.length} ${events.length === 1 ? "event" : "events"}` : "";
  const hidden = events.length - MAX_PILLS;
  const bars = events.slice(0, events.length > MAX_BARS ? MAX_BARS - 1 : MAX_BARS);
  return (
    // Named by what it shows, never an aria-label over it (UX audit NEW-2, axe label-content-name-mismatch, WCAG 2.5.3):
    // the date and its count in words (the number she sees among them), then the chips and "+N more" in their own words.
    <td
      role="gridcell" data-day={day} tabIndex={active ? 0 : -1} aria-current={today ? "date" : undefined}
      onFocus={(e) => { if (e.target === e.currentTarget) onFocusDay(day); }}
      className={cn(outside && "is-outside")}
    >
      <span className="sr-only">{label}{count}</span>
      <span aria-hidden className={cn("twc-cal__num", today && "is-today")}>
        {Number(day.slice(8))}
      </span>
      <div className="hidden flex-col gap-1 sm:flex">
        {events.slice(0, MAX_PILLS).map((e) => <CalendarEventPill key={e.uid} event={e} day={day} locale={locale} tabbable={active} business={business} going={going?.has(e.uid)} kinds={kinds} />)}
      </div>
      {/* Phones have no room for titles: any day with events opens its list, and the whole cell is the tap target. */}
      {events.length > 0 && (
        // eslint-disable-next-line no-restricted-syntax -- the month cell's +more, the whole cell to a finger
        <button
          type="button" tabIndex={active ? 0 : -1} onClick={() => onMore(day)}
          className={cn("twc-cal__more after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-sb-ink sm:after:hidden", hidden <= 0 && "sm:hidden")}
        >
          <span aria-hidden className="twc-cal__bars sm:hidden">
            {bars.map((e) => <span key={e.uid} className={cn("twc-cal__line", kindClass(eventKind(e), kinds))} />)}
            {events.length > bars.length && <span className="twc-cal__rest">+{events.length - bars.length}</span>}
          </span>
          <span className="sr-only sm:hidden">{events.length} {events.length === 1 ? "event" : "events"}</span>
          {hidden > 0 && <span className="hidden sm:inline">+{hidden} more</span>}
          <span className="sr-only"> on {label}</span>
        </button>
      )}
    </td>
  );
}

/**
 * A WAI-ARIA grid with one tab stop: arrows move by day and week, Home/End to the week's ends, PageUp/PageDown by
 * month. Tab then reaches the focused day's events. `events` should cover the whole grid, the neighbouring months'
 * leading and trailing days too (`useGridEvents`), or those days look empty.
 */
export function MonthCalendar({ month, events, onMonthChange, locale: localeProp, business, going, hideTitle = false, next, categories, lead }: {
  month: string; events: CalEvent[]; onMonthChange: (month: string) => void; locale?: string; business?: string;
  /**
   * For a month with no event of its own, given once that is known: the first event that isn't cancelled in a later
   * month (`calAfterQuery`), or null when there is none. The month then says it is empty and either offers the way to
   * that event's month or says nothing is announced after it. The offer only ever goes forward: an event in this month
   * or an earlier one, or a cancelled one, is no offer. Left out (still loading, or the read failed), an empty grid
   * says nothing.
   */
  next?: Pick<CalEvent, "startTime" | "timeZone" | "status"> | null;
  /**
   * The page's whole category list (the server's, for the filter): each category's colour comes from it, so it is the
   * same in every month. Left out, the colours come from the categories of the events given.
   */
  categories?: readonly string[];
  /** Uids of the events the signed-in member is going to, marked with a tick. */
  going?: ReadonlySet<string>;
  /** The page's own heading already names the month: the grid's title is then only announced, not shown again. */
  hideTitle?: boolean;
  /** What opens the row over the grid, opposite the month's buttons: the members' Events and Zooms tabs. */
  lead?: React.ReactNode;
}) {
  const visitor = useVisitorLocale();
  const locale = localeProp ?? visitor;
  const weekStart = firstWeekday(locale);
  const cells = monthCells(month, weekStart);
  const days = byEventDay(events);
  const [today, setToday] = React.useState<string | null>(null);
  React.useEffect(() => setToday(dayKey(new Date().toISOString(), browserTimeZone())), []);
  const [cursor, setCursor] = React.useState(`${month}-01`);
  const [openDay, setOpenDay] = React.useState<string | null>(null);
  const grid = React.useRef<HTMLTableElement>(null);
  const moved = React.useRef<string | null>(null);
  const dayPanel = React.useRef<HTMLHeadingElement>(null);
  const active = cells.includes(cursor) ? cursor : `${month}-01`;

  // The month comes from the URL, a render after the key press, so focus waits until the target day is on screen.
  React.useEffect(() => {
    if (moved.current !== active) return;
    moved.current = null;
    grid.current?.querySelector<HTMLElement>(`[data-day="${active}"]`)?.focus();
  }, [active]);
  // The whole list comes into view, not only its heading: on a phone it opens under the grid, past the screen's end.
  React.useEffect(() => {
    if (!openDay) return;
    dayPanel.current?.closest("section")?.scrollIntoView?.({ block: "nearest" });
    dayPanel.current?.focus({ preventScroll: true });
  }, [openDay]);

  const go = (day: string) => {
    moved.current = day;
    if (!day.startsWith(month)) onMonthChange(day.slice(0, 7));
    setCursor(day);
  };
  const shiftKeepingDay = (by: number) => {
    const next = shiftMonth(month, by);
    const last = new Date(Date.UTC(+next.slice(0, 4), +next.slice(5), 0)).getUTCDate();
    go(`${next}-${String(Math.min(+active.slice(8), last)).padStart(2, "0")}`);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).getAttribute("role") !== "gridcell") return;
    const column = (new Date(utc(active)).getUTCDay() - weekStart + 7) % 7;
    const moves: Record<string, () => void> = {
      ArrowLeft: () => go(addDays(active, -1)), ArrowRight: () => go(addDays(active, 1)),
      ArrowUp: () => go(addDays(active, -7)), ArrowDown: () => go(addDays(active, 7)),
      Home: () => go(addDays(active, -column)), End: () => go(addDays(active, 6 - column)),
      PageUp: () => shiftKeepingDay(-1), PageDown: () => shiftKeepingDay(1),
      Enter: () => { if (days.get(active)?.length) setOpenDay(active); },
    };
    const move = moves[e.key];
    if (!move) return;
    e.preventDefault();
    move();
  };
  const goToday = () => {
    const now = today ?? dayKey(new Date().toISOString(), browserTimeZone());
    setOpenDay(null);
    onMonthChange(now.slice(0, 7));
    setCursor(now);
  };

  const title = monthTitle(month, locale);
  const empty = next !== undefined && ![...days.keys()].some((day) => day.startsWith(month));
  const ahead = next && next.status !== "CANCELLED" ? monthKey(next.startTime, next.timeZone) : undefined;
  const nextMonth = ahead && ahead > month ? ahead : undefined;
  const kinds = React.useMemo(() => gridKinds(categories ?? events.map((e) => e.category)), [categories, events]);
  // Past its seven kinds the legend names what the grid shows: the neighbouring months' events only on the days drawn here.
  const shown = cells.flatMap((day) => days.get(day) ?? []);
  const heads = cells.slice(0, 7).map((d) => ({
    short: new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "short" }).format(utc(d)),
    long: new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "long" }).format(utc(d)),
  }));
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  const openEvents = openDay ? days.get(openDay) ?? [] : [];

  return (
    <div className="flex flex-col gap-4">
      <div className="twc-cal__top">
        {lead}
        {hideTitle ? <p aria-live="polite" className="sr-only">{title}</p> : <h3 aria-live="polite" className="twc-cal-title">{title}</h3>}
        {/* Above the grid, not under it (UX audit CAL-01): on a phone the grid fills the screen, and an empty grid with its
            reason below the fold reads as broken. Beside the month's buttons where there is room, so nothing moves. */}
        {empty && (
          <div role="status" className="twc-cal__note flex flex-wrap items-center gap-x-4 gap-y-2 text-sb-ink">
            <p className="max-sm:text-pretty">{next === null ? `No events in ${title}, and none announced after it yet.` : `No events in ${title}.`}</p>
            {nextMonth && (
              <Button variant="outline" size="caps" onClick={() => { setOpenDay(null); onMonthChange(nextMonth); }}>
                Next event: {monthTitle(nextMonth, locale)}
              </Button>
            )}
          </div>
        )}
        <div className="twc-cal__bar">
          <ArrowButton dir="prev" label="Previous month" onClick={() => { setOpenDay(null); onMonthChange(shiftMonth(month, -1)); }} />
          <Button variant="outline" size="caps" onClick={goToday}>Today</Button>
          <ArrowButton dir="next" label="Next month" onClick={() => { setOpenDay(null); onMonthChange(shiftMonth(month, 1)); }} />
        </div>
      </div>
      <table ref={grid} role="grid" aria-label={title} onKeyDown={onKeyDown} className="twc-cal">
        <thead>
          <tr>
            {heads.map((h) => <th key={h.long} scope="col" abbr={h.long}><span aria-hidden>{h.short}</span><span className="sr-only">{h.long}</span></th>)}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0]}>
              {week.map((day) => (
                <CalendarDayCell
                  key={day} day={day} month={month} events={days.get(day) ?? []} locale={locale} today={day === today} active={day === active}
                  onFocusDay={setCursor} onMore={setOpenDay} business={business} going={going} kinds={kinds}
                />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <KindLegend events={shown} kinds={kinds} />
      {openDay && (
        <section key={openDay} aria-labelledby="calendar-day" className="twc-cal-day flex scroll-my-4 flex-col gap-2 border border-sb-ink bg-sb-cream p-4">
          <div className="flex items-center justify-between gap-3">
            <h4 id="calendar-day" ref={dayPanel} tabIndex={-1} className="font-display text-[26px] font-extrabold leading-none text-balance outline-none max-sm:text-[22px] [font-stretch:75%]">
              {new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" }).format(utc(openDay))}
            </h4>
            <Button
              variant="outline" size="caps"
              onClick={() => { const day = openDay; setOpenDay(null); grid.current?.querySelector<HTMLElement>(`[data-day="${day}"]`)?.focus(); }}
            >Close</Button>
          </div>
          <ul className="twc-daylist">
            {openEvents.map((e) => (
              <li key={e.uid}>
                {eventKind(e) && <span className={cn("twc-e", kindClass(eventKind(e), kinds))}>{eventKind(e)}</span>}
                <Link to="/events/$slug" params={{ slug: e.slug }} {...(business ? { search: { business } } : {})} className="twc-link">
                  {/* One piece of text, so on a phone (a flex row, 44px tall) the tick stays on its first line. */}
                  <span>{going?.has(e.uid) && <span aria-hidden>✓ </span>}{timeOn(e, openDay, locale)} · {e.title}{e.status === "CANCELLED" ? " (cancelled)" : ""}{going?.has(e.uid) ? " (you’re going)" : ""}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * The grid's own shape while the month to open on is still being decided: the same bar, table and legend with nothing in
 * them, so nothing below moves when the month arrives. `month` only sets how many weeks it reserves; `lead` is the real
 * one, the only part of it that is there for a screen reader and the keyboard.
 */
export function MonthCalendarPlaceholder({ month, lead }: { month: string; lead?: React.ReactNode }) {
  const weeks = monthCells(month, firstWeekday(useVisitorLocale())).length / 7;
  return (
    <div className="flex flex-col gap-4">
      <div className="twc-cal__top">
        {lead}
        <div aria-hidden className="twc-cal__bar">
          <ArrowButton dir="prev" label="Previous month" disabled onClick={() => {}} />
          <Button variant="outline" size="caps" disabled>Today</Button>
          <ArrowButton dir="next" label="Next month" disabled onClick={() => {}} />
        </div>
      </div>
      <table aria-hidden className="twc-cal">
        <thead><tr>{Array.from({ length: 7 }, (_, i) => <th key={i}>&nbsp;</th>)}</tr></thead>
        <tbody>
          {Array.from({ length: weeks }, (_, w) => <tr key={w}>{Array.from({ length: 7 }, (_, i) => <td key={i} />)}</tr>)}
        </tbody>
      </table>
      <div aria-hidden className="contents"><KindLegend events={[]} kinds={new Map()} /></div>
    </div>
  );
}
