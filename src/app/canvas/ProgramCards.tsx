import { Link } from "@tanstack/react-router";
import { CoverImage } from "@/features/cal/events-ui";
import type { CalEvent } from "@/features/cal/types";
import { programCard } from "./program";

/**
 * The canvas home program (`evCards`): tall white cards on an ink band, scrolled sideways, the title, date and place set
 * vertically above the cover (or the constellation's colour without one), and a raffle-ticket stub at the foot. The title
 * is the card's one link, stretched over the whole card; the stub is decoration.
 */
export function ProgramCards({ events }: { events: CalEvent[] }) {
  return (
    <ol className="twc-evcards" aria-label="Upcoming events">
      {events.map((e, i) => {
        const c = programCard(e);
        const no = `${c.date.padStart(2, "0")}${i + 1}`;
        return (
          <li key={e.uid} className="twc-evc">
            <div className="twc-evc__top">
              <h3 className="twc-evc__name">
                <Link to="/events/$slug" params={{ slug: e.slug }} className="twc-evc__link">
                  {e.title}<span className="sr-only">, {c.go}</span>
                </Link>
              </h3>
              <p className="twc-evc__date">
                <time dateTime={e.startTime}>{c.day}<br />{c.weekday}</time>
                {c.short && <> · <abbr title={c.tag}>{c.short}</abbr></>}
              </p>
              <p className="twc-evc__meta">{c.note && <><b>{c.note}</b><br /></>}{c.hours}{c.where && <><br />{c.where}</>}</p>
            </div>
            <div className={`twc-evc__ph ${c.field}`}>
              <CoverImage event={e} />
            </div>
            <div className="twc-evc__foot" aria-hidden>
              <span className="twc-evc__go">{c.go} ↗</span>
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
