// The public events pages' pieces, on the canvas kit (twc-sections.css, twc-public.css). Everything here renders the allowlisted `CalEvent`.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { useToast } from "@/ui";
import { constellationName, eventField, placeName } from "@/app/canvas/program";
import { Icon, JoinButton } from "@/app/layout/twc";
import { isEnded, isFull, kindClass, locationKind, mapSearchUrl, spotsLeft, type GatheringsView } from "./event-state";
import { ACCESS_TAG, RSVP_PLACE_NAME, type CalEvent, type EventMode } from "./types";
import { CancelledBadge, CategoryChip, DateTimeText, EndedBadge, StatusBadge } from "./ui";
import { linkIn } from "./link-in";

export function EventStatus({ event }: { event: CalEvent }) {
  if (event.status === "CANCELLED") return <CancelledBadge />;
  if (isEnded(event)) return <EndedBadge />;
  if (isFull(event)) return <StatusBadge kind="full" />;
  return null;
}

/**
 * The categories on screen, each once, with its colour from `kinds` (`kindClasses` over the page's whole category
 * list, the chips' own source), for the calendar's legend. The ones that share stone are still each named.
 */
export function KindLegend({ events, kinds }: { events: Pick<CalEvent, "category">[]; kinds: ReadonlyMap<string, string> }) {
  const categories = [...new Set(events.flatMap((e) => (e.category?.trim() ? [e.category.trim()] : [])))].sort();
  if (!categories.length) return null;
  return (
    <ul aria-label="Categories" className="twc-legend">
      {categories.map((c) => <li key={c}><span aria-hidden className={cn("twc-e", kindClass(c, kinds))} />{c}</li>)}
    </ul>
  );
}

const pressable = "twc-choice twc-choice--filter";

export function EventsTabs({ tab, onChange }: { tab: "upcoming" | "past"; onChange: (tab: "upcoming" | "past") => void }) {
  return (
    <div role="group" aria-label="Which events" className="twc-filters mb-0">
      {(["upcoming", "past"] as const).map((t) => (
        <button key={t} type="button" aria-pressed={tab === t} className={pressable} onClick={() => onChange(t)}>
          {t === "upcoming" ? "Upcoming" : "Past"}
        </button>
      ))}
    </div>
  );
}

export function EventsViewToggle({ view, onChange }: { view: GatheringsView; onChange: (view: GatheringsView) => void }) {
  return (
    <div role="group" aria-label="View as" className="twc-filters mb-0 max-sm:order-first">
      {(["grid", "calendar"] as const).map((v) => (
        <button key={v} type="button" aria-pressed={view === v || (v === "grid" && view === "list")} className={pressable} onClick={() => onChange(v)}>
          {v === "grid" ? "List" : "Calendar"}
        </button>
      ))}
    </div>
  );
}

export function CategoryFilter({ categories, value, onChange }: { categories: string[]; value?: string; onChange: (category?: string) => void }) {
  const id = React.useId();
  if (!categories.length) return null;
  return (
    <div className="flex flex-col gap-3">
      <span id={id} className="twc-eyebrow text-sb-ink">Browse by category</span>
      <div role="group" aria-labelledby={id} className="twc-filters mb-0">
        <button type="button" aria-pressed={!value} className={pressable} onClick={() => onChange(undefined)}>All</button>
        {categories.map((c) => (
          <button key={c} type="button" aria-pressed={value === c} className={pressable} onClick={() => onChange(c)}>{c}</button>
        ))}
      </div>
    </div>
  );
}

/**
 * Writes to the URL a moment after typing stops, so each keystroke doesn't fetch. The field owns its text (audit A-53):
 * its own write coming back as `value` never replaces what has been typed since, and only a change from elsewhere (Back,
 * a link, a cleared filter) does.
 */
export function EventsSearch({ value, onChange }: { value?: string; onChange: (q?: string) => void }) {
  const [text, setText] = React.useState(value ?? "");
  const latest = React.useRef(onChange);
  const sent = React.useRef(value ?? "");
  React.useEffect(() => { latest.current = onChange; });
  React.useEffect(() => {
    if ((value ?? "") === sent.current) return;
    sent.current = value ?? "";
    setText(value ?? "");
  }, [value]);
  React.useEffect(() => {
    const next = text.trim();
    if (next === sent.current) return undefined;
    const timer = setTimeout(() => {
      if (next === sent.current) return;
      sent.current = next;
      latest.current(next || undefined);
    }, 300);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <div className="twc-field max-w-90 flex-1">
      <label htmlFor="gatherings-search">Search</label>
      <input
        id="gatherings-search" type="search" className="twc-input" value={text} maxLength={100}
        placeholder="Title, place or category" onChange={(e) => setText(e.target.value)}
      />
    </div>
  );
}

/**
 * The cover from our own origin (`coverSrc`). One that failed shows `fallback`, including a failure before hydration,
 * when React wasn't there yet to hear the error event.
 */
export function CoverImage({ event, className, fallback = null }: { event: Pick<CalEvent, "coverSrc">; className?: string; fallback?: React.ReactNode }) {
  const src = event.coverSrc;
  const [failed, setFailed] = React.useState<string | null>(null);
  if (!src || failed === src) return <>{fallback}</>;
  return (
    <img
      src={src} alt="" loading="lazy" className={cn("object-cover", className)} onError={() => setFailed(src)}
      ref={(img) => { if (img?.complete && !img.naturalWidth) setFailed(src); }}
    />
  );
}

const eventLink = (event: CalEvent, business?: string) => ({
  to: "/events/$slug" as const, params: { slug: event.slug }, ...(business ? { search: { business } } : {}),
});

export function SpotsLeft({ event }: { event: CalEvent }) {
  const left = spotsLeft(event);
  if (left === null) return null;
  return <span className="twc-chip twc-chip--ring">{left === 1 ? "1 spot left" : `${left} spots left`}</span>;
}

/**
 * The canvas programme: one lifted, gently tilted colour strip per event, its field its constellation's (`eventField`,
 * the colour it wears on the home program and its own page); its category is a chip. The title is the row's one link,
 * stretched over the whole strip (`twc-ev__link`), so the strip is the tap target and wears the focus ring. The place
 * is its name only, a call "Online": a list never prints a link.
 */
export function EventList({ events, business, going }: { events: CalEvent[]; business?: string; going?: ReadonlySet<string> }) {
  return (
    <ol className="twc-evs twc-evs--list twc-bleed">
      {events.map((e) => {
        const elsewhere = e.rsvp && e.status === "SCHEDULED" && !isEnded(e) ? e.rsvp : null;
        const where = placeName(e);
        return (
        <li key={e.uid} className={cn("twc-ev", eventField(e))}>
          <div className="min-w-0">
            <h3>
              <Link {...eventLink(e, business)} className="twc-ev__link">
                {e.title}
              </Link>
            </h3>
            {(e.category || e.access || e.status === "CANCELLED" || isEnded(e) || isFull(e) || spotsLeft(e) !== null || elsewhere || going?.has(e.uid)) && (
              <div className="twc-ev__tags">
                {going?.has(e.uid) && <span className="twc-chip bg-sb-ink text-sb-paper">You’re going</span>}
                {e.category && <CategoryChip category={e.category} />}
                {e.access && <span className="twc-chip twc-chip--ring">{ACCESS_TAG[e.access.kind]}</span>}
                <EventStatus event={e} />
                {elsewhere && <span className="twc-chip twc-chip--ring">{`RSVP on ${RSVP_PLACE_NAME[elsewhere.place]}`}</span>}
                <SpotsLeft event={e} />
              </div>
            )}
          </div>
          <p className="twc-meta"><EventDateTime event={e} /></p>
          <p className="twc-meta">{where && <EventLocation location={where} />}</p>
        </li>
        );
      })}
    </ol>
  );
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 border-t border-sb-ink bg-sb-cream px-6 py-8">
      <p className="font-display text-[32px] font-extrabold leading-none [font-stretch:75%]">{title}</p>
      {children && <div className="text-sb-ink">{children}</div>}
    </div>
  );
}

/** Rows, like the list that arrives: three stone strips the height of a programme row. */
export function EventsSkeleton() {
  return (
    <div role="status" aria-label="Loading events" className="flex flex-col gap-3">
      {[0, 1, 2].map((i) => <div key={i} className="h-28 bg-sb-cream motion-safe:animate-pulse" />)}
    </div>
  );
}

export function LoadMore({ onClick, busy, shown, total }: { onClick: () => void; busy: boolean; shown: number; total: number }) {
  if (shown >= total) return null;
  return (
    <div className="flex flex-col items-center gap-2 pt-4">
      <p className="text-sm text-sb-muted">Showing {shown} of {total}</p>
      <button type="button" className="twc-btn twc-btn--outline" disabled={busy} onClick={onClick}>{busy ? "Loading…" : "Show more"}</button>
    </div>
  );
}

/**
 * The next few gatherings, for /embed/events: each a row in its constellation's field, marked like every other list
 * (Cancelled, Ended, Full). Links open the site in a new tab, out of the frame.
 */
export function EventsWidget({ events }: { events: CalEvent[] }) {
  if (!events.length) return <p className="text-sb-muted">No events on the calendar yet.</p>;
  return (
    <ul className="flex flex-col">
      {events.map((e) => {
        const where = placeName(e);
        return (
          <li key={e.uid} className={cn("relative flex flex-col items-start gap-1.5 border-t border-sb-ink px-3 py-3", eventField(e))}>
            <a href={`/events/${encodeURIComponent(e.slug)}`} target="_blank" rel="noopener" className="twc-link font-display text-2xl font-extrabold leading-none [font-stretch:75%] after:absolute after:inset-0">
              {e.title}<span className="sr-only"> (opens in a new tab)</span>
            </a>
            <EventStatus event={e} />
            {e.access && <span className="twc-chip twc-chip--ring">{ACCESS_TAG[e.access.kind]}</span>}
            <EventDateTime event={e} />
            {where && <EventLocation location={where} />}
          </li>
        );
      })}
    </ul>
  );
}

/** A title longer than this steps down the canvas scale (`twc-h2` for `twc-display`), so a three-line title's lines never touch. */
export const LONG_TITLE = 40;

/**
 * The event page's head: the title band in the event's constellation field (the colour of its row everywhere), with
 * the date and the place under the title so both are in the first screen, then the whole poster, never taller than
 * 40vh. `children` sit under the place: the page's early RSVP button on small screens.
 */
export function EventHero({ event, membersOnly, children }: { event: CalEvent; membersOnly?: boolean; children?: React.ReactNode }) {
  return (
    <header>
      <div className="px-(--twc-gut) py-2">
        <Link to="/events" className="twc-link inline-flex min-h-11 w-fit items-center gap-1.5 font-plex text-xs uppercase tracking-[0.08em]">
          <Icon name="arrowLeft" className="size-3.5" /> All events
        </Link>
      </div>
      <div className={cn("twc-phd", eventField(event))}>
        <div className="min-w-0">
          <div className="mb-4 flex flex-wrap items-center gap-2 max-sm:empty:hidden">
            {event.category && <CategoryChip category={event.category} />}
            <EventStatus event={event} />
            {membersOnly && <span className="twc-chip">Members only</span>}
          </div>
          <h1 className={cn(event.title.length > LONG_TITLE ? "twc-h2" : "twc-display", "break-words")}>{event.title}</h1>
          <div className="mt-5 flex flex-col gap-2 text-[17px]">
            <EventDateTime event={event} className="text-base" />
            {event.location && <EventLocation location={event.location} mode={event.mode} map />}
            {event.mode === "hybrid" && !event.joinDetails && <span className="text-sm">Also online</span>}
            {/* 24px apart, so the two links' 44px hit areas (.twc-hit) meet without overlapping */}
            {event.joinDetails && <span className={event.location ? "mt-4" : undefined}><EventLocation location={event.joinDetails} join map /></span>}
          </div>
          {children}
        </div>
      </div>
      <CoverImage event={event} className="block max-h-[40vh] w-full border-t border-sb-ink bg-sb-cream object-contain" />
    </header>
  );
}

export function EventDateTime({ event, className }: { event: Pick<CalEvent, "startTime" | "endTime" | "timeZone">; className?: string }) {
  return (
    <span className={cn("inline-flex items-start gap-1.5 text-sm", className)}>
      <Icon name="clock" className="mt-0.5 size-3.5 flex-none max-sm:mt-[calc((1lh-14px)/2)]" />
      <DateTimeText iso={event.startTime} end={event.endTime} timeZone={event.timeZone} />
    </span>
  );
}

/**
 * Where it is. With `map`, a physical place links to a map search and a web address is a link of its own, both in a new
 * tab; an online location stays text. With `mode` (E-9) the stored answer says whether it is a place, never the text.
 * A visitor's event never holds a call's link: the server sends the address or "Online", and the call's details only to
 * a member or an admin (`join`, shown as how to join) or to a guest who answered. The programme rows leave it plain:
 * their one link is the title.
 */
export function EventLocation({ location, map = false, mode, join = false }: { location: string; map?: boolean; mode?: EventMode | null; join?: boolean }) {
  const callUrl = join ? linkIn(location) : null;
  const kind = !map ? "online" : join ? (callUrl ? "url" : "online")
    : mode === undefined || mode === null ? locationKind(location) : mode === "online" ? "online" : "place";
  const href = kind === "place" ? mapSearchUrl(location) : kind === "url" ? callUrl ?? location.trim() : null;
  return (
    <span className="inline-flex items-start gap-1.5 text-sm break-words">
      <Icon name="pin" className="mt-0.5 size-3.5 flex-none max-sm:mt-[calc((1lh-14px)/2)]" />
      {join && <span className="sr-only">How to join: </span>}
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className="twc-link twc-hit min-w-0 break-words">
          {location}<span className="sr-only">{kind === "place" ? " (opens map)" : " (opens in a new tab)"}</span>
        </a>
      ) : location}
    </span>
  );
}

/**
 * Who an event is for, in the membership spec's words (§3, members and guests), with the one way in for a visitor:
 * "Join to attend" for a members' event, prices and "Tickets open soon" for a ticketed one ("Pay at the door", with the
 * RSVP below, for one paid in person; SYE-69) (no checkout yet, so no
 * button), and for one open to guests the guest RSVP below. A price is the admin's own words, and a blank one is left out.
 */
export function EventAccessFacts({ event, visitor }: { event: Pick<CalEvent, "access" | "title" | "location" | "mode">; visitor: boolean }) {
  const access = event.access;
  if (!access) return null;
  const con = constellationName(event);
  const rows: [string, string][] = access.kind === "members"
    ? [["Members", con ? `Included, ${con} constellation` : "Included"], ["Guests", "Members only"]]
    : access.kind === "guests"
      ? [["Members", "Included"], ["Guests", "Come as a guest"]]
      : [
        ...(access.memberPrice ? [["Members", `Member price ${access.memberPrice}`] as [string, string]] : []),
        ...(access.guestPrice ? [["Guests", `Guest price ${access.guestPrice}`] as [string, string]] : []),
      ];
  return (
    <div className="flex flex-col gap-3">
      <span className="twc-eyebrow text-sb-ink">Who it’s for</span>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {rows.map(([who, what]) => (
          <React.Fragment key={who}><dt className="font-medium">{who}</dt><dd>{what}</dd></React.Fragment>
        ))}
      </dl>
      {access.kind === "ticketed" && !access.online && <p className="text-sm">{access.atDoor ? "Pay at the door." : "Tickets open soon."}</p>}
      {visitor && access.kind === "members" && <div><JoinButton>Join to attend</JoinButton></div>}
    </div>
  );
}

/** Plain text, always: line breaks are kept and nothing is parsed as markup. */
export function EventDescription({ text }: { text: string | null }) {
  if (!text) return null;
  return <p className="twc-measure text-[17px]/[1.6] break-words whitespace-pre-line">{text}</p>;
}

export function HostCard({ host }: { host: CalEvent["host"] }) {
  if (!host.name) return null;
  return (
    <div className="flex flex-col gap-1 border-t border-sb-ink pt-3">
      <span className="twc-eyebrow text-sb-ink">Hosted by</span>
      <span className="font-display text-[26px] font-extrabold leading-none [font-stretch:75%]">{host.name}</span>
    </div>
  );
}

export function CapacityBar({ event }: { event: Pick<CalEvent, "capacity" | "spotsLeft"> }) {
  if (event.capacity === null) return null;
  const left = Math.max(event.spotsLeft ?? 0, 0);
  const taken = Math.min(event.capacity - left, event.capacity);
  return (
    <div className="flex flex-col gap-1.5">
      <progress className="h-2.5 w-full appearance-none overflow-hidden rounded-full border border-sb-ink bg-sb-paper [&::-moz-progress-bar]:bg-sb-ink [&::-webkit-progress-bar]:bg-sb-paper [&::-webkit-progress-value]:bg-sb-ink" max={event.capacity} value={taken} aria-label="Spots taken">{taken} of {event.capacity}</progress>
      <span className="text-sm">{left === 0 ? "No spots left" : `${left} of ${event.capacity} spots left`}</span>
    </div>
  );
}

export function AttendanceSummary({ event }: { event: CalEvent }) {
  return (
    <p className="text-sm">
      <strong className="font-medium">{event.goingCount}</strong> going
      {event.maybeCount > 0 && <> · <strong className="font-medium">{event.maybeCount}</strong> maybe</>}
    </p>
  );
}

export function AttendeeList({ names }: { names: string[] }) {
  if (!names.length) return null;
  return (
    <div className="flex flex-col gap-2 border-t border-sb-ink pt-3">
      <span className="twc-eyebrow text-sb-ink">Who’s coming</span>
      <ul className="flex flex-wrap gap-2">{names.map((n, i) => <li key={`${n}-${i}`} className="twc-chip twc-chip--ring">{n}</li>)}</ul>
    </div>
  );
}

export function ShareButton({ title, path }: { title: string; path: string }) {
  const { toast, toastNode } = useToast();
  const share = async () => {
    const url = new URL(path, window.location.origin).href;
    try {
      if (typeof navigator.share === "function") return await navigator.share({ title, url });
      await navigator.clipboard.writeText(url);
      toast("Link copied", { done: true });
    } catch (error) {
      if ((error as Error).name !== "AbortError") toast("Couldn’t copy the link. You can copy it from the address bar.");
    }
    return undefined;
  };
  return (
    <>
      <button type="button" className="twc-btn twc-btn--outline twc-btn--sm" onClick={() => void share()}>Share</button>
      {toastNode}
    </>
  );
}
