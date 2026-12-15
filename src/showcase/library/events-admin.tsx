import * as React from "react";
import { AdminEventsTable, CancelEventDialog, EventEditorForm, PublishBar, RsvpTable, WaitlistCard } from "@/features/cal/admin-ui";
import { adminCalEventsQuery, adminCalRsvpsQuery, adminCalWaitlistQuery } from "@/features/cal/queries";
import { Card } from "@/app/layout/app-ui";
import { ADMIN_EVENTS, ADMIN_LIST, RSVPS, WAITLIST } from "@/showcase/events-fixtures";
import { InTheBrowser, SeededEvents, Submitted } from "@/showcase/events-kit";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const CATEGORIES = ["Film", "Market", "Outdoors", "Party", "Supper", "Talk", "Workshop"];
const failedRsvps = { ...ADMIN_EVENTS.open, uid: "specimen-supper-rsvps-failed" };
const emptyWaitlist = { ...ADMIN_EVENTS.open, uid: "specimen-supper-nobody-waiting" };

/** An editor at the width of the event page's Details card. */
const Editor = ({ children }: { children: React.ReactNode }) => <div className="w-[680px] max-w-full"><Card title="Details">{children}</Card></div>;
const Wide = ({ children }: { children: React.ReactNode }) => <div className="w-[760px] max-w-full">{children}</div>;

const entry: Entry = {
  id: "events-admin", name: "Admin event pages", group: "Events", source: "src/features/cal/admin-ui.tsx",
  use: "/admin/events and an event’s own admin page: the list, publishing a draft, RSVPs, the waitlist and the editor.",
  render: () => (
    <SeededEvents
      data={[
        [adminCalEventsQuery({ tab: "upcoming", skip: 0 }).queryKey, { events: ADMIN_LIST, total: ADMIN_LIST.length, categories: CATEGORIES }],
        [adminCalRsvpsQuery(ADMIN_EVENTS.open.uid).queryKey, RSVPS],
        [adminCalWaitlistQuery(ADMIN_EVENTS.full.uid).queryKey, WAITLIST],
        [adminCalWaitlistQuery(ADMIN_EVENTS.spotOpen.uid).queryKey, WAITLIST],
        [adminCalWaitlistQuery(emptyWaitlist.uid).queryKey, []],
      ]}
      failed={[adminCalRsvpsQuery(failedRsvps.uid).queryKey]}
    ><InTheBrowser>
      <Stage title="The events list" on="app" className="block">
        <State name="public, members only, link only, draft, full, a spot open, cancelled, on Partiful" className="w-full">
          <AdminEventsTable events={ADMIN_LIST} caption="Upcoming events" />
        </State>
      </Stage>
      <Stage title="Above the editor" on="app">
        <State name="a draft: publish it"><Wide><PublishBar event={ADMIN_EVENTS.draft} /></Wide></State>
        <State name="cancel the event"><CancelEventDialog event={ADMIN_EVENTS.open} /></State>
      </Stage>
      <Stage title="RSVPs and the waitlist" on="app">
        <State name="RSVPs"><Wide><RsvpTable event={ADMIN_EVENTS.open} /></Wide></State>
        <State name="RSVPs couldn’t load"><Wide><RsvpTable event={failedRsvps} /></Wide></State>
        <State name="waitlist, full"><Wide><WaitlistCard event={ADMIN_EVENTS.full} /></Wide></State>
        <State name="waitlist, a spot open"><Wide><WaitlistCard event={ADMIN_EVENTS.spotOpen} /></Wide></State>
        <State name="nobody waiting"><Wide><WaitlistCard event={emptyWaitlist} /></Wide></State>
      </Stage>
      <Stage title="The editor" on="app">
        <State name="a new event"><Editor><EventEditorForm /></Editor></State>
        <State name="sent empty: checked and refused"><Editor><Submitted><EventEditorForm /></Submitted></Editor></State>
        <State name="editing, members only and online"><Editor><EventEditorForm event={ADMIN_EVENTS.members} /></Editor></State>
        <State name="editing, RSVPs on Partiful"><Editor><EventEditorForm event={ADMIN_EVENTS.elsewhere} /></Editor></State>
        <State name="editing a draft, ticketed"><Editor><EventEditorForm event={{ ...ADMIN_EVENTS.draft, access: { kind: "ticketed", memberPrice: "$30", guestPrice: "$45", memberCents: 3000, guestCents: 4500, online: true } }} /></Editor></State>
      </Stage>
    </InTheBrowser></SeededEvents>
  ),
};
export default entry;
