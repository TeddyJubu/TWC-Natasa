// "Upcoming" on "My profile" (owner's design, 2026-12-19): each event a ticket, its date torn off at the top, with her
// answer on it. One she is going to is lime and stamped.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { eventsQuery, plansQuery, type EventRow, type MemberPlan } from "@/features/events/queries";
import { usePlanChange, type PlanChange } from "@/features/events/mutations";
import { eventWhen } from "@/features/events/format";
import { Button, buttonClass, Chip, Empty, FormAlert, Icon, LoadError, RuledHeading, TextButton, TextLink } from "@/ui";
import { placeName } from "@/app/canvas/program";
import { OutsideRsvpLink } from "@/features/cal/ui";
import { errorMessage } from "./helpers";

/** Two rows of three; the rest behind "Show all", but never one she has answered. */
const FIRST = 6;

/** Her real answer on each event comes from one call (plansQuery). Approved members only: before that the page shows what unlocks. */
export function GatheringsList({ userId }: { userId: string }) {
  const eventsState = useQuery(eventsQuery);
  const plansState = useQuery(plansQuery(userId));
  const change = usePlanChange(userId);
  const [all, setAll] = React.useState(false);
  const headingId = React.useId();
  const list = React.useRef<HTMLOListElement>(null);
  const events = eventsState.data ?? [];
  const plans = new Map((plansState.data ?? []).map((p) => [p.eventId, p]));
  const shown = all ? events : events.filter((e, i) => i < FIRST || plans.has(e.id));
  // The button goes as it answers: focus moves to the first ticket it brought.
  const showAll = () => {
    const first = events.find((e) => !shown.includes(e));
    setAll(true);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-event="${CSS.escape(first?.id ?? "")}"] a`)?.focus());
  };
  return (
    <section id="events" aria-label="Events" className="me-events">
      <RuledHeading id={headingId}>{events.length > 0 ? `Upcoming · ${events.length} ${events.length === 1 ? "event" : "events"}` : "Upcoming"}</RuledHeading>
      {(eventsState.isError || plansState.isError) && (
        <LoadError
          message="We couldn’t load upcoming events."
          error={eventsState.error ?? plansState.error}
          onRetry={() => Promise.all([eventsState, plansState].filter((s) => s.isError).map((s) => s.refetch()))}
        />
      )}
      {change.isError && <FormAlert className="mb-3">{errorMessage(change.error)}</FormAlert>}
      {eventsState.isSuccess && events.length === 0 && (
        <Empty icon="calendar-days">No events on the calendar yet. We’ll post the next one here.</Empty>
      )}
      {shown.length > 0 && (
        <ol ref={list} aria-labelledby={headingId} className="air-tickets">
          {shown.map((ev) => (
            <Ticket
              key={ev.id} ev={ev} plan={plans.get(ev.id)}
              // Until her answers are in, nothing offers a seat she may already hold.
              ready={plansState.isSuccess} busy={change.isPending} sending={change.isPending && change.variables?.eventId === ev.id} onChange={(c) => change.mutate(c)}
            />
          ))}
        </ol>
      )}
      {shown.length < events.length && <p className="me-events__all"><Button variant="outline" onClick={showAll}>Show all {events.length} events</Button></p>}
    </section>
  );
}

/** "4:30 PM", "10:00 AM – 1:00 PM"; the start alone when it has no end, or one on another day. */
function hours(ev: EventRow) {
  const from = eventWhen(ev.starts_at);
  const to = ev.ends_at ? eventWhen(ev.ends_at) : null;
  return to && to.day === from.day && to.month === from.month && to.time !== from.time ? `${from.time} – ${to.time}` : from.time;
}

/** `busy` while any answer is on its way (one at a time); `sending` while it is this event's, which its button shows. */
function Ticket({ ev, plan, ready, busy, sending, onChange }: {
  ev: EventRow; plan?: MemberPlan; ready: boolean; busy: boolean; sending: boolean; onChange: (change: PlanChange) => void;
}) {
  const when = eventWhen(ev.starts_at);
  const going = plan?.status === "GOING";
  const maybe = plan?.status === "MAYBE";
  const waiting = !!plan?.waitlisted && !going;
  // The place's name, a call as "Online": a list never prints a link (the event's page has it for members).
  const where = placeName(ev);
  const named = (verb: string, prep: string) => <>{verb}<span className="sr-only"> {prep} {ev.title}</span></>;
  // The pressed one turns while her answer is sent; the rest wait, unpressable, until it lands.
  const answer = (label: string, prep: string, sent: Omit<PlanChange, "eventId">) => (
    <Button variant="outline" size="compact" className="shrink-0" disabled={(busy && !sending) || !ready} busy={sending} onClick={() => onChange({ eventId: ev.id, ...sent } as PlanChange)}>
      {named(label, prep)}
    </Button>
  );
  const seat = () => answer("RSVP", "to", { going: true });
  const joinWaitlist = (label: string) => answer(label, "for", { waitlist: true });
  const cantMake = (
    <TextButton look="tool" disabled={busy} onClick={() => onChange({ eventId: ev.id, going: false })}>
      {named("Can’t make it", "to")}
    </TextButton>
  );

  return (
    <li className={cn("air-ticket", going && "air-ticket--going")} data-event={ev.id}>
      <div className="air-ticket__date">
        <p>
          <b>{when.day}</b>
          <span className="me-mono">{when.month} · {when.weekday}{ev.neighborhood && <small>{ev.neighborhood}</small>}</span>
        </p>
        {going && <span aria-hidden className="air-ticket__stamp">You’re going</span>}
      </div>
      <div className="air-ticket__tear" aria-hidden />
      <div className="air-ticket__body">
        {/* The event page takes a slug or a uid, so a row without a slug still opens its page. */}
        <h4><TextLink look="quiet" to="/events/$slug" params={{ slug: ev.slug || ev.id }}>{ev.title}</TextLink></h4>
        <ul className="air-ticket__facts">
          {where && <li><Icon name="map-pin" />{where}</li>}
          <li><Icon name="clock" />{hours(ev)}</li>
          {ev.atDoor && <li className="air-ticket__price"><Icon name="tag" />{ev.atDoor.memberPrice ? `Member price ${ev.atDoor.memberPrice} · pay at the door` : "Pay at the door"}</li>}
        </ul>
        {ev.description && <p className="air-ticket__about whitespace-pre-line">{ev.description}</p>}
        <div className="air-ticket__foot">
          {ev.membersOnly && <Chip>Members only</Chip>}
          {/* Her answer is a state with a quiet way out; an invitation is the only button with a border. */}
          <div className="air-ticket__acts">
            {ev.rsvp && !ev.ticketed ? (
              <OutsideRsvpLink rsvp={ev.rsvp} title={ev.title} className={buttonClass({ variant: "outline", size: "compact" }, "shrink-0")} />
            ) : going ? (
              <>
                {cantMake}
                {/* A state, not a button: drawn as the ink pill it answered with, and deaf to the pointer. */}
                <span className={buttonClass({ size: "compact" }, "pointer-events-none")}><Icon name="check" />Going</span>
              </>
            ) : waiting ? (
              <>
                <TextButton look="tool" disabled={busy} onClick={() => onChange({ eventId: ev.id, waitlist: false })}>
                  {named("Leave the waitlist", "for")}
                </TextButton>
                <Chip tone="pending">On the waitlist</Chip>
              </>
            ) : maybe ? (
              <>
                {cantMake}
                <Chip>Maybe</Chip>
                {ev.ticketed ? null : ev.full ? joinWaitlist("Join the waitlist") : seat()}
              </>
            ) : plan?.ticket ? (
              // She said she can't go, and her ticket is still paid for: the event's page has the way back.
              <TextLink look="tool" to="/events/$slug" params={{ slug: ev.slug || ev.id }}>{named("You have a ticket", "to")}</TextLink>
            ) : ev.onSale ? (
              // Bought on the event's own page (SYE-79); a full one is sold out, and has no waitlist.
              ev.full ? <span className="me-quiet">Sold out</span>
                : <TextLink look="tool" to="/events/$slug" params={{ slug: ev.slug || ev.id }}>{named("Get tickets", "to")}</TextLink>
            ) : ev.ticketed ? (
              // No seat and no waitlist until tickets exist (SYE-54); an answer from before keeps its way out above.
              <span className="me-quiet">Tickets open soon</span>
            ) : ev.full ? (
              joinWaitlist("Full · Join the waitlist")
            ) : (
              seat()
            )}
          </div>
        </div>
      </div>
    </li>
  );
}
