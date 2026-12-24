// The public events pages' pieces, on the canvas kit (twc-sections.css, twc-public.css). Everything here renders the allowlisted `CalEvent`.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { BackLink, Changing, Chip, Empty, Field, FilterPills, Icon as UiIcon, Img, SearchField, ShowMore, Skeleton, TextButton, useToast } from "@/ui";
import { constellationName, eventField, placeName } from "@/app/canvas/program";
import { Icon, JoinButton } from "@/app/layout/twc";
import { eventKind, isEnded, isFull, kindClass, LEGEND_KINDS, locationKind, mapSearchUrl, spotsLeft, type GatheringsView } from "./event-state";
import { ACCESS_TAG, RSVP_PLACE_NAME, type CalEvent, type EventMode } from "./types";
import { CancelledBadge, CategoryChip, DateTimeText, EndedBadge, StatusBadge } from "./ui";
import { eventHeadline, fitsOneLine, placeLines, type StoryBlock } from "./event-story";
import { linkIn } from "./link-in";
import { useVisitorLocale } from "./locale";
import { longRange } from "./time";

export function EventStatus({ event }: { event: CalEvent }) {
  if (event.status === "CANCELLED") return <CancelledBadge />;
  if (isEnded(event)) return <EndedBadge />;
  if (isFull(event)) return <StatusBadge kind="full" />;
  return null;
}

/**
 * The month grid's legend: the canvas's seven kinds, always and in its order, then every other category on screen, each
 * once, with its colour from `kinds` (`gridKinds`, the chips' own source). The ones that share stone are still each named.
 */
export function KindLegend({ events, kinds }: { events: Pick<CalEvent, "category" | "title">[]; kinds: ReadonlyMap<string, string> }) {
  const named = new Set(LEGEND_KINDS.map((k) => k.className));
  const others = [...new Set(events.map(eventKind))].filter((c) => c && !named.has(kindClass(c, kinds))).sort();
  return (
    <ul aria-label="Categories" className="twc-legend">
      {LEGEND_KINDS.map((k) => <li key={k.kind}><span aria-hidden className={cn("twc-e", k.className)} />{k.name}</li>)}
      {others.map((c) => <li key={c}><span aria-hidden className={cn("twc-e", kindClass(c, kinds))} />{c}</li>)}
    </ul>
  );
}

export function EventsTabs({ tab, onChange }: { tab: "upcoming" | "past"; onChange: (tab: "upcoming" | "past") => void }) {
  return (
    <FilterPills label="Which events" value={tab} onChange={onChange} options={[{ value: "upcoming", label: "Upcoming" }, { value: "past", label: "Past" }]} />
  );
}

export function EventsViewToggle({ view, onChange }: { view: GatheringsView; onChange: (view: GatheringsView) => void }) {
  return (
    <FilterPills label="View as" className="max-sm:order-first" value={view === "calendar" ? "calendar" : "grid"} onChange={onChange}
      options={[{ value: "grid", label: "List" }, { value: "calendar", label: "Calendar" }]} />
  );
}

/** `scrolls`: on a phone the pills keep one line that slides sideways, so the filter's height is known before its categories are. */
export function CategoryFilter({ categories, value, onChange, scrolls }: { categories: string[]; value?: string; onChange: (category?: string) => void; scrolls?: boolean }) {
  const id = React.useId();
  if (!categories.length) return null;
  return (
    <div className="flex flex-col gap-3">
      <span id={id} className="twc-eyebrow text-sb-ink">Browse by category</span>
      <FilterPills<string | undefined> labelledBy={id} value={value || undefined} onChange={onChange} scrolls={scrolls}
        options={[{ value: undefined, label: "All" }, ...categories.map((c) => ({ value: c, label: c }))]} />
    </div>
  );
}

/**
 * Writes to the URL a moment after typing stops, so each keystroke doesn't fetch. The field owns its text (audit A-53):
 * its own write coming back as `value` never replaces what has been typed since, and only a change from elsewhere (Back,
 * a link, a cleared filter) does.
 */
export function EventsSearch({ value, onChange, busy = false }: { value?: string; onChange: (q?: string) => void; /** Its results are on the way. */ busy?: boolean }) {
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
    <Field label="Search" className="max-w-90 flex-1">
      {(p) => <SearchField {...p} value={text} maxLength={100} placeholder="Title, place or category" busy={busy && text.trim() !== ""} onValue={setText} />}
    </Field>
  );
}

/** The cover from our own origin (`coverSrc`), or `fallback` when there is none or it doesn't come. */
export const CoverImage = ({ event, className, fallback }: { event: Pick<CalEvent, "coverSrc">; className?: string; fallback?: React.ReactNode }) =>
  <Img src={event.coverSrc} alt="" loading="lazy" className={cn("object-cover", className)} fallback={fallback} />;

const eventLink = (event: CalEvent, business?: string) => ({
  to: "/events/$slug" as const, params: { slug: event.slug }, ...(business ? { search: { business } } : {}),
});

export function SpotsLeft({ event }: { event: CalEvent }) {
  const left = spotsLeft(event);
  if (left === null) return null;
  return <Chip look="tag" tone="outline">{left === 1 ? "1 spot left" : `${left} spots left`}</Chip>;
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
                {going?.has(e.uid) && <Chip look="tag" tone="ok">You’re going</Chip>}
                {e.category && <CategoryChip category={e.category} />}
                {e.access && <Chip look="tag" tone="outline">{ACCESS_TAG[e.access.kind]}</Chip>}
                <EventStatus event={e} />
                {elsewhere && <Chip look="tag" tone="outline">{`RSVP on ${RSVP_PLACE_NAME[elsewhere.place]}`}</Chip>}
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

export const EmptyState = ({ title, children }: { title: string; children?: React.ReactNode }) => <Empty icon="calendar-days" title={title}>{children}</Empty>;

/** Three strips the height of a programme row, where the list arrives. */
export const EventsSkeleton = () => <Skeleton shape="strip" label="Loading events" />;

export function LoadMore({ onClick, busy, shown, total }: { onClick: () => void; busy: boolean; shown: number; total: number }) {
  if (shown >= total) return null;
  return (
    <ShowMore className="pt-4" busy={busy} onClick={onClick} note={<>Showing <Changing value={shown} roll>{shown}</Changing> of {total}</>} />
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
            {e.access && <Chip look="tag" tone="outline">{ACCESS_TAG[e.access.kind]}</Chip>}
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
 * The event page's cover, in the event's constellation field (the colour of its row everywhere): the way back, whose it
 * is and Share, then the title across the page, with the day on the left under it and the place on the right, so the
 * poster (EventCover) can stand between them. `children` sit under the place: the page's early RSVP button on small screens.
 */
export function EventHero({ event, membersOnly, children }: { event: CalEvent; membersOnly?: boolean; children?: React.ReactNode }) {
  const locale = useVisitorLocale();
  const field = eventField(event), title = eventHeadline(event);
  const when = longRange(event.startTime, event.endTime, event.timeZone, locale);
  const whose = [constellationName(event), event.category?.trim()].filter(Boolean).join(" · ");
  return (
    <header>
      <div className={cn("twc-evtop", field)}>
        <BackLink to="/events" className="font-medium text-sb-ink">All events</BackLink>
        {whose && <p className="twc-eyebrow text-sb-ink">{whose}</p>}
        <div className="twc-evtop__share"><ShareButton title={event.title} path={`/events/${encodeURIComponent(event.slug)}`} /></div>
      </div>
      <div className={cn("twc-phd twc-evband", field)}>
        <div className="mb-3 flex flex-wrap items-center justify-center gap-2 empty:hidden">
          <EventStatus event={event} />
          {membersOnly && <Chip look="tag">Members only</Chip>}
        </div>
        <h1 className={cn(title.length > LONG_TITLE ? "twc-h2" : "twc-display", "twc-evtitle", fitsOneLine(title) && "twc-evtitle--line")}>{title}</h1>
        <div className="twc-evlines">
          <time dateTime={event.startTime}>
            <span className="twc-evlines__big">{when.day}</span> <span className="twc-evlines__small">{when.hours}</span>
          </time>
          <div className="twc-evlines__where">
            {event.location && <EventLocation location={event.location} mode={event.mode} map cover />}
            {event.mode === "hybrid" && !event.joinDetails && <span className="twc-evlines__small">Also online</span>}
            {/* 24px apart, so the two links' 44px hit areas (.twc-hit) meet without overlapping */}
            {event.joinDetails && <span className={event.location ? "mt-4" : undefined}><EventLocation location={event.joinDetails} join map /></span>}
          </div>
        </div>
        {children}
      </div>
    </header>
  );
}

/** The whole poster, never cropped, its caption the description's own first line. On a wide screen it rises into the cover. */
export function EventCover({ event, caption }: { event: Pick<CalEvent, "coverSrc">; caption?: string }) {
  if (!event.coverSrc && !caption) return null;
  return (
    <figure className="twc-evposter">
      <CoverImage event={event} className="max-h-[40vh] object-contain lg:max-h-[550px]" />
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

/** The description's paragraphs: plain text, always. Line breaks are kept and nothing is parsed as markup. */
export function EventStoryBlocks({ blocks }: { blocks: StoryBlock[] }) {
  return blocks.map((b, i) => (
    <section key={i}>
      {b.title && <h2 className="twc-s3">{b.title}</h2>}
      <p>{b.text}</p>
    </section>
  ));
}

/** What an event has left and who runs it, ruled under its poster; a number it doesn't have is left out. */
export function EventFacts({ event }: { event: CalEvent }) {
  const over = event.status === "CANCELLED" || isEnded(event);
  const counted = !event.rsvp && event.status !== "CANCELLED";
  const rows: [string, string][] = [];
  if (!over && event.capacity !== null && event.spotsLeft !== null) rows.push(["Spots left", event.spotsLeft > 0 ? `${event.spotsLeft} of ${event.capacity}` : "None"]);
  if (counted && event.goingCount > 0) rows.push(["Going", String(event.goingCount)]);
  if (counted && event.maybeCount > 0) rows.push(["Maybe", String(event.maybeCount)]);
  if (event.host.name) rows.push(["Host", event.host.name]);
  if (!rows.length) return null;
  return <dl className="twc-evfacts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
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
export function EventLocation({ location, map = false, mode, join = false, cover = false }: { location: string; map?: boolean; mode?: EventMode | null; join?: boolean; /** The event page's cover: the place's name large over its address, no pin. A link is never set large. */ cover?: boolean }) {
  const callUrl = join ? linkIn(location) : null;
  const kind = !map ? "online" : join ? (callUrl ? "url" : "online")
    : mode === undefined || mode === null ? locationKind(location) : mode === "online" ? "online" : "place";
  const href = kind === "place" ? mapSearchUrl(location) : kind === "url" ? callUrl ?? location.trim() : null;
  if (cover && kind !== "url") {
    const [name, rest] = placeLines(location);
    // Two lines are one place to a screen reader, so it hears the address as it was written.
    const words = rest
      ? <><span className="sr-only">{location}</span><span aria-hidden className="twc-evlines__big">{name}</span><span aria-hidden className="twc-evlines__small">{rest}</span></>
      : <span className="twc-evlines__big">{name}</span>;
    return href
      ? <a href={href} target="_blank" rel="noopener noreferrer" className="twc-link twc-hit block break-words">{words}<span className="sr-only"> (opens map)</span></a>
      : <span className="block break-words">{words}</span>;
  }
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
      <TextButton look="quiet" className="twc-evshare" onClick={() => void share()}><UiIcon name="share" weight="light" /> Share</TextButton>
      {toastNode}
    </>
  );
}
