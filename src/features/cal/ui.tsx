// The Cal pages' shared pieces. They use the `sb-*` tokens and `twc-*` classes, which `.air` re-points, so the same
// component sits right on the public scrapbook pages and the internal airmail ones.
import { cn } from "@/index";
import { Button, ButtonAnchor, Chip, type ChipTone } from "@/ui";
export { LoadError as ErrorBanner } from "@/ui";
import { useVisitorLocale } from "./locale";
import { buildIcs, formatDay, formatRange, formatTime, googleCalendarUrl, zoneLabel } from "./time";
import { RSVP_PLACE_NAME, slugify, type OutsideRsvp } from "./types";

export type StatusKind = "cancelled" | "ended" | "full" | "hidden" | "scheduled" | "accepted" | "pending" | "rejected";
const STATUS: Record<StatusKind, { label: string; tone: ChipTone }> = {
  cancelled: { label: "Cancelled", tone: "ok" },
  ended: { label: "Ended", tone: "outline" },
  full: { label: "Full", tone: "pending" },
  hidden: { label: "Unlisted", tone: "outline" },
  scheduled: { label: "Scheduled", tone: "outline" },
  accepted: { label: "Confirmed", tone: "ok" },
  pending: { label: "Awaiting confirmation", tone: "pending" },
  rejected: { label: "Declined", tone: "outline" },
};

export const StatusBadge = ({ kind, label, className }: { kind: StatusKind; label?: string; className?: string }) =>
  <Chip look="tag" tone={STATUS[kind].tone} className={className}>{label ?? STATUS[kind].label}</Chip>;
export const CancelledBadge = () => <StatusBadge kind="cancelled" />;
export const EndedBadge = () => <StatusBadge kind="ended" />;
export const CategoryChip = ({ category, className }: { category: string; className?: string }) => <Chip look="tag" tone="outline" className={className}>{category}</Chip>;

/** The way to an event's RSVP on Partiful or Luma: always a new tab, and the other side isn't told which page it was. */
export function OutsideRsvpLink({ rsvp, title, label, className }: { rsvp: OutsideRsvp; title: string; label?: string; className?: string }) {
  return (
    <a href={rsvp.url} target="_blank" rel="noopener noreferrer" className={className}>
      {label ?? `RSVP on ${RSVP_PLACE_NAME[rsvp.place]}`}<span className="sr-only"> for {title} (opens in a new tab)</span>
    </a>
  );
}

export function DateTimeText({ iso, end, timeZone, mode = "range", className }: {
  iso: string; end?: string; timeZone: string; mode?: "range" | "day" | "time"; className?: string;
}) {
  const locale = useVisitorLocale();
  const text = mode === "day"
    ? formatDay({ iso, timeZone, locale })
    : mode === "time"
      ? `${formatTime({ iso, timeZone, locale })} ${zoneLabel({ iso, timeZone, locale })}`
      : formatRange(iso, end ?? iso, timeZone, locale);
  const [day, ...time] = text.split(" · ");
  // On a phone the time always has a line of its own under the day, so every strip in a list breaks the same way and no
  // line ends in a lone dot; never "6:00" over "PM".
  return <time dateTime={iso} className={className}>{day}{time.length > 0 && <><span className="max-sm:hidden"> · </span><span className="max-sm:block">{time.join(" · ")}</span></>}</time>;
}

/** An .ics download, built in the browser, plus a Google Calendar link. */
export function AddToCalendar({ entry, className }: { entry: Parameters<typeof buildIcs>[0]; className?: string }) {
  const download = () => {
    const url = URL.createObjectURL(new Blob([buildIcs(entry)], { type: "text/calendar;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${slugify(entry.title) || "event"}.ics`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className={cn("flex flex-wrap gap-2", className)}>
      <Button variant="outline" size="caps" onClick={download}>Add to calendar (.ics)</Button>
      <ButtonAnchor variant="outline" size="caps" href={googleCalendarUrl(entry)} newTab>Google Calendar</ButtonAnchor>
    </div>
  );
}
