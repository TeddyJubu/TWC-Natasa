// The Past tab of /events: a card per event, its flyer over its date, name, place and note (the owner's approved
// prototype, 2026-12-14). Only an event with a page of its own, one from Cal, is a link; nothing here takes an RSVP.
import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { CONSTELLATIONS } from "@/app/canvas/constellations";
import { eventField } from "@/app/canvas/program";
import { CoverImage } from "@/features/cal/events-ui";
import { useVisitorLocale } from "@/features/cal/locale";
import { formatDay, formatRange, formatTime, zoneLabel } from "@/features/cal/time";
import { CancelledBadge } from "@/features/cal/ui";
import type { PastEvent } from "./past-events";

function When({ event: { startTime: iso, endTime, timeZone } }: { event: PastEvent }) {
  const locale = useVisitorLocale();
  const at = { iso, timeZone, locale };
  const [day, ...time] = (endTime ? formatRange(iso, endTime, timeZone, locale) : `${formatDay(at)} · ${formatTime(at)} ${zoneLabel(at)}`).split(" · ");
  return <time dateTime={iso}>{day}<span className="max-sm:hidden"> · </span><span className="inline-block max-sm:block">{time.join(" · ")}</span></time>; // on a narrow card the time moves down whole, on a phone always
}

/** Cal's own cover first, then the kept flyer; with neither, the constellation's field and name, never a stand-in photo. */
function Flyer({ event: { event, flyer, constellation } }: { event: PastEvent }) {
  const kept = flyer ? <img src={flyer.src} alt={flyer.alt} loading="lazy" decoding="async" className={flyer.whole ? undefined : "twc-past__fill"} />
    : <span aria-hidden className={cn("twc-past__none", eventField({ title: constellation ?? "", location: null, mode: null }))}>{constellation ?? "The Women’s Collective"}</span>;
  return <div className="twc-past__ph">{event ? <CoverImage event={event} fallback={kept} /> : kept}</div>;
}

/** The canvas date line ends on the constellation's two letters (NB, WQ), its name in the abbreviation's title. */
const shortOf = (name: string) => CONSTELLATIONS.find((c) => c.name === name)?.short;

export function PastEvents({ events, business }: { events: readonly PastEvent[]; business?: string }) {
  return (
    <ol className="twc-past">
      {events.map((e) => (
        <li key={e.key} className="twc-past__card">
          <Flyer event={e} />
          <p className="twc-past__date"><When event={e} />{e.constellation && <> · <abbr title={e.constellation}>{shortOf(e.constellation) ?? e.constellation}</abbr></>}</p>
          <h3>
            {e.event
              ? <Link to="/events/$slug" params={{ slug: e.event.slug }} {...(business ? { search: { business } } : {})} className="twc-past__link">{e.title}</Link>
              : e.title}
          </h3>
          {e.event?.status === "CANCELLED" && <p><CancelledBadge /></p>}
          {e.where && <p className="twc-past__where">{e.where}</p>}
          {e.note && <p className="twc-past__note">{e.note}</p>}
        </li>
      ))}
    </ol>
  );
}
