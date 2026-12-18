import { Link } from "@tanstack/react-router";
import { CoverImage } from "@/features/cal/events-ui";
import { isEnded, spotsLeft } from "@/features/cal/event-state";
import { zoneLabel } from "@/features/cal/time";
import { ACCESS_TAG, RSVP_PLACE_NAME, type CalEvent } from "@/features/cal/types";
import { Chip } from "@/ui";
import { programCard } from "./program";

/** What a member reads on a card of hers beyond its date and place; a cancelled or ended event says only that she was going. */
function tagsOf(e: CalEvent, going: boolean): string[] {
  const open = e.status === "SCHEDULED" && !isEnded(e), left = spotsLeft(e);
  return [
    ...(going ? [open ? "You’re going" : "You were going"] : []),
    ...(e.membersOnly ? ["Members only"] : []),
    ...(open && e.access ? [ACCESS_TAG[e.access.kind]] : []),
    ...(left === null ? [] : [left === 1 ? "1 spot left" : `${left} spots left`]),
    ...(open && e.rsvp ? [`RSVP on ${RSVP_PLACE_NAME[e.rsvp.place]}`] : []),
  ];
}

/**
 * The canvas home program (`evCards`): tall white cards on an ink band, scrolled sideways, the title, date and place set
 * vertically above the cover (or the constellation's colour without one), and a raffle-ticket stub at the foot. The title
 * is the card's one link, stretched over the whole card; the stub is decoration. The hours name their zone ("7:00–9:00 pm
 * EST"), as every event time does; a business calendar's cards keep `business` in their links, so the event page reads
 * the same calendar. `going` (the members' /calendar: the uids she is going to) also lays what each event is to her over
 * its flyer, as small tags: that she is going, that only members see it, who it's for, the seats left and where people
 * RSVP when that isn't here. A card she is going to opens its details, never an RSVP she has already sent.
 */
export function ProgramCards({ events, business, going, label = "Upcoming events" }: {
  events: CalEvent[]; business?: string; going?: ReadonlySet<string>; label?: string;
}) {
  return (
    <ol className="twc-evcards" aria-label={label}>
      {events.map((e, i) => {
        const c = programCard(e);
        const tags = going ? tagsOf(e, going.has(e.uid)) : [];
        const go = going?.has(e.uid) ? "Details" : c.go;
        const no = `${c.date.padStart(2, "0")}${i + 1}`;
        return (
          <li key={e.uid} className="twc-evc">
            <div className="twc-evc__top">
              <h3 className="twc-evc__name">
                <Link to="/events/$slug" params={{ slug: e.slug }} {...(business ? { search: { business } } : {})} className="twc-evc__link">
                  {e.title}<span className="sr-only">, {go}</span>
                </Link>
              </h3>
              <p className="twc-evc__date">
                <time dateTime={e.startTime}>{c.day}<br />{c.weekday}</time>
                {c.short && <> · <abbr title={c.tag}>{c.short}</abbr></>}
              </p>
              <p className="twc-evc__meta">{c.note && <><b>{c.note}</b><br /></>}{c.hours} {zoneLabel({ iso: e.startTime, timeZone: e.timeZone, locale: "en-US" })}{c.where && <><br />{c.where}</>}</p>
            </div>
            <div className={`twc-evc__ph ${c.field}`}>
              <CoverImage event={e} />
              {tags.length > 0 && <p className="twc-evc__tags">{tags.map((t, n) => <Chip key={t} look="tag" tone={n === 0 && going?.has(e.uid) ? "ok" : "muted"}>{t}</Chip>)}</p>}
            </div>
            <div className="twc-evc__foot" aria-hidden>
              <span className="twc-evc__go">{go} ↗</span>
              <span className="twc-evc__tix">
                <span className="twc-evc__no">★ {no} ★</span>
                <span className="twc-evc__mid">
                  <svg className="twc-evc__star" viewBox="0 0 24 24"><path d="M12 1.6l3.1 7.1 7.7.7-5.8 5.1 1.7 7.6L12 18.1l-6.7 4 1.7-7.6-5.8-5.1 7.7-.7z" fill="currentColor" /></svg>
                  <b>Lucky<br />you</b>
                </span>
                <span className="twc-evc__no">★ {no} ★</span>
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
