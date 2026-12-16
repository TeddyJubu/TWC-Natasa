import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { Neighborhood } from "@/features/neighborhoods/queries";
import { toneFor } from "@/features/neighborhoods/tone";
import { eventsQuery, plansQuery, type EventRow, type MemberPlan } from "@/features/events/queries";
import { usePlanChange, type PlanChange } from "@/features/events/mutations";
import { eventWhen } from "@/features/events/format";
import { Button, buttonClass, Chip, DateBlock, Empty, FormAlert, Icon, LoadError, Section, TextButton, TextLink } from "@/ui";
import { placeName } from "@/app/canvas/program";
import { OutsideRsvpLink } from "@/features/cal/ui";
import { errorMessage, hoodStyle } from "./helpers";
import { welcomedInWording } from "@/features/membership/plans";
import { Locked } from "./shared";

/** Upcoming events with her answers; applicants see what unlocks. */
export function GatheringsList({ userId, approved, applied, declined, hoodList }: { userId: string; approved: boolean; applied: boolean; declined: boolean; hoodList: Neighborhood[] }) {
  return (
    <Section id="events" title="Events" subtitle={declined ? "For members of the collective" : "Save your seat at what’s coming up"}>
      {approved ? <Events userId={userId} hoodList={hoodList} /> : <Locked applied={applied} declined={declined} line={welcomedInWording("Events", true)} />}
    </Section>
  );
}

/**
 * Her real answer on each event, from one call (plansQuery): the events she has answered first, under "Your plans",
 * then the rest under "Coming up".
 */
function Events({ userId, hoodList }: { userId: string; hoodList: Neighborhood[] }) {
  const eventsState = useQuery(eventsQuery);
  const plansState = useQuery(plansQuery(userId));
  const change = usePlanChange(userId);
  const id = React.useId();
  const events = eventsState.data ?? [];
  const plans = new Map((plansState.data ?? []).map((p) => [p.eventId, p]));
  const mine = events.filter((ev) => plans.has(ev.id));
  const rest = events.filter((ev) => !plans.has(ev.id));
  const ticket = (ev: EventRow) => (
    <Ticket
      key={ev.id} ev={ev} plan={plans.get(ev.id)} color={toneFor(ev.neighborhood, hoodList)?.color}
      // Until her answers are in, nothing offers a seat she may already hold.
      ready={plansState.isSuccess} busy={change.isPending} sending={change.isPending && change.variables?.eventId === ev.id} onChange={(c) => change.mutate(c)}
      // Under "Your plans" and "Coming up" (h3) when she has plans; otherwise straight under the card's h2.
      heading={mine.length > 0 ? "h4" : "h3"}
    />
  );

  return (
    <>
      {(eventsState.isError || plansState.isError) && (
        <LoadError
          message="We couldn’t load upcoming events."
          onRetry={() => Promise.all([eventsState, plansState].filter((s) => s.isError).map((s) => s.refetch()))}
        />
      )}
      {change.isError && <FormAlert className="mb-3">{errorMessage(change.error)}</FormAlert>}
      {eventsState.isSuccess && events.length === 0 && (
        <Empty icon="calendar-days">No events on the calendar yet. We’ll post the next one here.</Empty>
      )}
      {mine.length > 0 && (
        <>
          <h3 id={`${id}-plans`} className="air-lbl">Your plans</h3>
          <ol aria-labelledby={`${id}-plans`} className="air-tickets lg:grid-cols-2">{mine.map(ticket)}</ol>
        </>
      )}
      {rest.length > 0 && (
        <>
          {mine.length > 0 && <h3 id={`${id}-next`} className="air-lbl mt-8">Coming up</h3>}
          <ol aria-labelledby={mine.length > 0 ? `${id}-next` : undefined} className="air-tickets lg:grid-cols-2">{rest.map(ticket)}</ol>
        </>
      )}
    </>
  );
}

/** `busy` while any answer is on its way (one at a time); `sending` while it is this event's, which its button shows. */
function Ticket({ ev, plan, color, ready, busy, sending, onChange, heading: H }: {
  ev: EventRow; plan?: MemberPlan; color?: string; ready: boolean; busy: boolean; sending: boolean; onChange: (change: PlanChange) => void; heading: "h3" | "h4";
}) {
  const when = eventWhen(ev.starts_at);
  const going = plan?.status === "GOING";
  const maybe = plan?.status === "MAYBE";
  const waiting = !!plan?.waitlisted && !going;
  // The place's name, a call as "Online": a list never prints a link (the event's page has it for members).
  const where = placeName(ev);
  // Only the parts she has: an event without a neighborhood leaves no empty part between two dots.
  const facts: { key: string; part: React.ReactNode }[] = [
    ...(where ? [{ key: "where", part: where }] : []),
    ...(ev.neighborhood ? [{ key: "hood", part: <span className="inline-flex items-center gap-1.5">{color && <span aria-hidden className="size-2 rounded-full bg-(--hood)" style={hoodStyle(color)} />}{ev.neighborhood}</span> }] : []),
    { key: "time", part: when.time },
  ];
  const named = (verb: string, prep: string) => <>{verb}<span className="sr-only"> {prep} {ev.title}</span></>;
  // The pressed one turns while her answer is sent; the rest wait, unpressable, until it lands.
  const seat = (label: string) => (
    <Button variant="outline" size="compact" className="shrink-0" disabled={(busy && !sending) || !ready} busy={sending} onClick={() => onChange({ eventId: ev.id, going: true })}>
      {named(label, "at")}
    </Button>
  );
  const joinWaitlist = (label: string) => (
    <Button variant="outline" size="compact" className="shrink-0" disabled={(busy && !sending) || !ready} busy={sending} onClick={() => onChange({ eventId: ev.id, waitlist: true })}>
      {named(label, "for")}
    </Button>
  );
  const cantMake = (
    <TextButton look="tool" disabled={busy} onClick={() => onChange({ eventId: ev.id, going: false })}>
      {named("Can’t make it", "to")}
    </TextButton>
  );

  return (
    <li className="air-ticket">
      <DateBlock when={when} />
      <div className="air-t-body">
        {/* The event page takes a slug or a uid, so a row without a slug still opens its page. */}
        <H>
          <TextLink look="quiet" to="/events/$slug" params={{ slug: ev.slug || ev.id }} className="twc-hit inline-block">{ev.title}</TextLink>
        </H>
        <p className="air-meta">
          <Icon name="map-pin" />
          <span><span className="sr-only">{when.weekday}, {when.month} {when.day} · </span>{facts.map(({ key, part }, i) => <React.Fragment key={key}>{i > 0 && " · "}{part}</React.Fragment>)}</span>
        </p>
        {ev.membersOnly && <p><Chip>Members only</Chip></p>}
        {ev.atDoor && <p className="air-meta">{ev.atDoor.memberPrice ? `Member price ${ev.atDoor.memberPrice} · pay at the door` : "Pay at the door"}</p>}
        <div className="air-t-row">
          {ev.description && <p className="whitespace-pre-line">{ev.description}</p>}
          {/* Her answer is a state with a quiet way out; an invitation is the only button with a border. */}
          <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2">
            {ev.rsvp && !ev.ticketed ? (
              <OutsideRsvpLink rsvp={ev.rsvp} title={ev.title} className={buttonClass({ variant: "outline", size: "compact" }, "shrink-0")} />
            ) : going ? (
              <>
                {/* A state, not a button: drawn as the ink pill it answered with, and deaf to the pointer. */}
                <span className={buttonClass({ size: "compact" }, "pointer-events-none")}><Icon name="check" />You’re going</span>
                {cantMake}
              </>
            ) : waiting ? (
              <>
                <Chip tone="pending">On the waitlist</Chip>
                <TextButton look="tool" disabled={busy} onClick={() => onChange({ eventId: ev.id, waitlist: false })}>
                  {named("Leave the waitlist", "for")}
                </TextButton>
              </>
            ) : maybe ? (
              <>
                <Chip>Maybe</Chip>
                {ev.ticketed ? null : ev.full ? joinWaitlist("Join the waitlist") : seat("Going")}
                {cantMake}
              </>
            ) : ev.ticketed ? (
              // No seat and no waitlist until tickets exist (SYE-54); an answer from before keeps its way out above.
              <span className="air-meta">Tickets open soon</span>
            ) : ev.full ? (
              joinWaitlist("Full · Join the waitlist")
            ) : (
              seat("Going")
            )}
          </div>
        </div>
      </div>
    </li>
  );
}
