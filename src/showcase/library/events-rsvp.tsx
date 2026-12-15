import * as React from "react";
import { RsvpForm, RsvpPanel } from "@/features/cal/rsvp";
import { keepUntil, memberEventRsvpQuery, rememberWaitlist, storeRsvp, type LastRsvp } from "@/features/cal/queries";
import type { CalEvent, MemberEventRsvp } from "@/features/cal/types";
import { EVENTS } from "@/showcase/events-fixtures";
import { SeededEvents, Submitted } from "@/showcase/events-kit";
import { Stage, State, type Entry } from "@/showcase/library-kit";

/** The panel at the width it has beside an event's page. */
const Box = ({ children }: { children: React.ReactNode }) => <div className="w-[380px] max-w-full">{children}</div>;

const bea: LastRsvp = { name: "Bea Sample", email: "bea@example.com", status: "GOING", plusOnes: 1 };
/** Each remembered state gets its own event, so what this device keeps for one never shows on another's panel. */
const as = (e: CalEvent, uid: string): CalEvent => ({ ...e, uid });
const going = as(EVENTS.open, "specimen-supper-going");
const maybe = as(EVENTS.open, "specimen-supper-maybe");
const waiting = as(EVENTS.full, "specimen-walk-waiting");

/** What a guest's device keeps after she answered (or joined the waitlist), put there before the panel reads it. */
function Remembered({ event, rsvp, waitlist, children }: { event: CalEvent; rsvp?: LastRsvp; waitlist?: string; children: React.ReactNode }) {
  React.useLayoutEffect(() => {
    keepUntil(event.uid, event.endTime);
    if (rsvp) storeRsvp(event.uid, rsvp, `${event.uid}-rsvp`);
    if (waitlist) rememberWaitlist(event.uid, waitlist);
  }, [event, rsvp, waitlist]);
  return <>{children}</>;
}

const member = (event: CalEvent, answer: MemberEventRsvp) => [memberEventRsvpQuery(event.uid).queryKey, answer] as const;
const memberDone = as(EVENTS.open, "specimen-supper-member-going");
const memberMaybe = as(EVENTS.open, "specimen-supper-member-maybe");
const memberFull = as(EVENTS.full, "specimen-walk-member");
const memberWaiting = as(EVENTS.full, "specimen-walk-member-waiting");
const memberFailed = as(EVENTS.open, "specimen-supper-member-failed");
const ticketsSoon = { ...EVENTS.ticketed, uid: "specimen-ticketed-soon" };
const onSale: CalEvent = { ...EVENTS.ticketed, access: { ...EVENTS.ticketed.access!, online: true } };

const entry: Entry = {
  id: "events-rsvp", name: "RSVP box", group: "Events", source: "src/features/cal/rsvp.tsx",
  use: "Beside every event’s page: a guest answers with the form, a member in one tap, a full event offers its waitlist.",
  render: () => (
    <SeededEvents
      data={[
        member(EVENTS.open, { status: null, plusOnes: 0, waitlisted: false }),
        member(memberDone, { status: "GOING", plusOnes: 1, waitlisted: false }),
        member(memberMaybe, { status: "MAYBE", plusOnes: 0, waitlisted: false }),
        member(memberFull, { status: null, plusOnes: 0, waitlisted: false }),
        member(memberWaiting, { status: null, plusOnes: 0, waitlisted: true }),
        [["ticket", "specimen-paid"], "confirmed"], [["ticket", "specimen-refunding"], "refunding"],
      ]}
      failed={[memberEventRsvpQuery(memberFailed.uid).queryKey]}
    >
      <Stage title="A guest">
        <State name="open, signed out"><Box><RsvpPanel event={EVENTS.open} signedIn={false} /></Box></State>
        <State name="two spots left"><Box><RsvpPanel event={EVENTS.fewLeft} /></Box></State>
        <State name="full: the waitlist first"><Box><RsvpPanel event={EVENTS.full} /></Box></State>
        <State name="sent empty: checked and refused"><Box><Submitted><RsvpPanel event={as(EVENTS.open, "specimen-supper-refused")} /></Submitted></Box></State>
        <State name="couldn’t reach the server"><Box><div className="twc-card bg-sb-cream"><Submitted><RsvpForm event={EVENTS.open} initial={{ ...bea, status: "MAYBE" }} onSaved={() => {}} /></Submitted></div></Box></State>
      </Stage>
      <Stage title="A guest who answered, on this device">
        <State name="going, bringing one"><Box><Remembered event={going} rsvp={bea}><RsvpPanel event={going} /></Remembered></Box></State>
        <State name="maybe"><Box><Remembered event={maybe} rsvp={{ ...bea, status: "MAYBE", plusOnes: 0 }}><RsvpPanel event={maybe} /></Remembered></Box></State>
        <State name="waitlisted"><Box><Remembered event={waiting} waitlist="bea@example.com"><RsvpPanel event={waiting} /></Remembered></Box></State>
      </Stage>
      <Stage title="A member, one tap">
        <State name="no answer yet"><Box><RsvpPanel event={EVENTS.open} member /></Box></State>
        <State name="going"><Box><RsvpPanel event={memberDone} member /></Box></State>
        <State name="maybe"><Box><RsvpPanel event={memberMaybe} member /></Box></State>
        <State name="full"><Box><RsvpPanel event={memberFull} member /></Box></State>
        <State name="waitlisted"><Box><RsvpPanel event={memberWaiting} member /></Box></State>
        <State name="her answer couldn’t load"><Box><RsvpPanel event={memberFailed} member /></Box></State>
        <State name="still asking who is looking"><Box><RsvpPanel event={EVENTS.open} checking /></Box></State>
      </Stage>
      <Stage title="Closed, elsewhere, members and tickets">
        <State name="cancelled"><Box><RsvpPanel event={EVENTS.cancelled} /></Box></State>
        <State name="ended"><Box><RsvpPanel event={EVENTS.past} /></Box></State>
        <State name="members only, a visitor"><Box><RsvpPanel event={EVENTS.membersOnly} signedIn={false} /></Box></State>
        <State name="RSVPs on Partiful"><Box><RsvpPanel event={EVENTS.elsewhere} /></Box></State>
        <State name="tickets open soon"><Box><RsvpPanel event={ticketsSoon} signedIn={false} /></Box></State>
        <State name="tickets on sale"><Box><RsvpPanel event={onSale} signedIn={false} /></Box></State>
        <State name="back from paying: seat saved"><Box><RsvpPanel event={onSale} ticket="specimen-paid" /></Box></State>
        <State name="back from paying: refunding"><Box><RsvpPanel event={onSale} ticket="specimen-refunding" /></Box></State>
      </Stage>
    </SeededEvents>
  ),
};
export default entry;
