// The open item: who and what in its kind's colour, everything needed to decide, then its decisions, which are the
// section's own (the same questions, words and rules). Look: waiting.css.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { MailTo } from "@/app/layout/app-ui";
import { sectionItem } from "@/app/layout/shell-nav";
import { cn } from "@/index";
import { BackButton, Button, Icon, LoadError } from "@/ui";
import { eventFacts } from "@/features/contact/inbox-kinds";
import { reviewEntries } from "@/features/member-links/schema";
import { ZoomAnswer } from "@/features/zoom/AdminZooms";
import { monthName, rivalsOf, wishOf, zoomNotes, ZOOM_TIER, type AdminZoomHost } from "@/features/zoom/zoom";
import { ApplicationDecisions, DuplicateWarning } from "../ApplicationsPanel";
import { BookingDecisions } from "../BookingsPanel";
import { formatDate, formatDay, type AnswerEntry } from "../format";
import { AnswerValue, Notes } from "../kit";
import { applicationAnswers, applicationFacts, inboxAbout, notesFor, paymentText } from "../kit-shared";
import { adminNotesQuery, type AdminApplication, type AdminBooking, type AdminMember } from "../queries";
import type { WaitingDecisions } from "./waiting-decide";
import { KINDS, waited, type WaitingItem } from "./waiting-items";

/** Each item's own row on its section's page, where that row has an address. */
const ROW_ID = { applications: "application", inbox: "message", reviews: "review", bookings: "booking", zoom: null } as const;

type Fact = [label: string, value: React.ReactNode];
/** Facts side by side where they fit; a long one has the line to itself. */
const Facts = ({ of }: { of: Fact[] }) => (
  <dl className="ahw-facts">
    {of.filter(([, value]) => Boolean(value)).map(([label, value]) => (
      <div key={label} data-long={(typeof value === "string" && value.length > 60) || undefined}><dt>{label}</dt><dd>{value}</dd></div>
    ))}
  </dl>
);
const Answers = ({ entries }: { entries: AnswerEntry[] }) => (
  <Facts of={entries.map((e): Fact => [e.label, typeof e.value === "string" && e.value.length > 60 ? e.value : <AnswerValue value={e.value} />])} />
);
const Words = ({ children }: { children: string }) => <p className="ahw-words">{children}</p>;

export function OpenItem({ item, members, zooms, decide, heading, onBack, onNext }: {
  item: WaitingItem; members: AdminMember[] | undefined; zooms: AdminZoomHost[]; decide: WaitingDecisions;
  heading: React.Ref<HTMLHeadingElement>; /** The way back to the list, where the item is open over it. */ onBack?: () => void;
  /** The way on from an item that stopped waiting without her (another admin answered it): it has nothing left to decide. */ onNext?: () => void;
}) {
  const id = React.useId();
  const row = ROW_ID[item.kind];
  const age = waited(item.at);
  return (
    <article aria-labelledby={id} className="ahw-item">
      {onBack && <div className={cn("ahw-back", KINDS[item.kind].field)}><BackButton onClick={onBack}>Back to the list</BackButton></div>}
      <div className="ahw-read ui-scroll">
        <header className={cn("ahw-head", KINDS[item.kind].field)}>
          <h3 id={id} ref={heading} tabIndex={-1}>{item.name}</h3>
          <p>
            <b>{item.word}</b>
            <span>Came {formatDate(item.at)}{age !== "Today" && `, ${age} ago`}</span>
            {item.where && <span>{item.where}</span>}
          </p>
        </header>
        <div className="ahw-body"><Body item={item} members={members} zooms={zooms} /></div>
      </div>
      <footer className="ahw-foot">
        {onNext ? (
          <>
            <p role="alert" className="ahw-gone">This has already been handled, so there is nothing left to decide.</p>
            <Button variant="outline" size="compact" onClick={onNext}>Open the next one</Button>
          </>
        ) : (
          <>
            <div className="ahw-acts"><Answer item={item} decide={decide} /></div>
            {/* Applications shows twenty at a time, newest first: her name brings her row onto the page. */}
            <Link to="/admin/$section" params={{ section: item.kind }} search={item.kind === "applications" ? { q: item.name } : {}} hash={row ? `${row}-${item.row.id}` : undefined} className="ah-more twc-hit">
              Open in {sectionItem(item.kind).label}<Icon name="arrow-right" />
            </Link>
          </>
        )}
      </footer>
    </article>
  );
}

function Body({ item, members, zooms }: { item: WaitingItem; members: AdminMember[] | undefined; zooms: AdminZoomHost[] }) {
  switch (item.kind) {
    case "applications": return <ApplicationBody app={item.row} />;
    case "inbox": {
      const m = item.row;
      // An event request's own answers, each a fact here; the head already says which constellation.
      const facts = eventFacts(m).map((line): Fact => [line.slice(0, line.indexOf(": ")), line.slice(line.indexOf(": ") + 2)]).filter(([, value]) => value !== item.where);
      return (
        <>
          <Facts of={[["Email", <MailTo email={m.email} />], ...(facts.length ? facts : [["About", inboxAbout(m)] as Fact]), ["Replied", m.replied_at && `${formatDate(m.replied_at)}${m.replied_by ? ` by ${m.replied_by}` : ""}`]]} />
          {m.message && <Words>{m.message}</Words>}
        </>
      );
    }
    case "reviews": {
      const entries = reviewEntries(item.row.answers), email = item.row.answers.email;
      return (
        <>
          {typeof email === "string" && email && <Facts of={[["Email", <MailTo email={email} />]]} />}
          {entries.length > 0 ? <Answers entries={entries} /> : <p className="ahw-note">She sent it without an answer.</p>}
        </>
      );
    }
    case "bookings": return <BookingBody booking={item.row} email={members?.find((m) => m.id === item.row.user_id)?.email ?? null} />;
    case "zoom": {
      const z = item.row;
      return (
        <>
          <p className="ahw-topic">{z.topic}</p>
          <Facts of={[["Month", monthName(z.month)], ["Day", wishOf(z)], ["Email", <MailTo email={z.email} />], ["Plan", z.tier && (ZOOM_TIER[z.tier] ?? z.tier)]]} />
          {z.note && <Words>{z.note}</Words>}
          {zoomNotes(z, rivalsOf(z, zooms)).map((note) => <p key={note} className="ahw-note">{note}</p>)}
        </>
      );
    }
  }
}

function ApplicationBody({ app }: { app: AdminApplication }) {
  const notes = useQuery(adminNotesQuery);
  const answers = applicationAnswers(app);
  const [origin, plan, ...rest] = applicationFacts(app);
  return (
    <>
      <DuplicateWarning app={app} />
      <Facts of={[["Email", <MailTo email={app.email} />], ["Plan", plan!.replace(/^Plan: /, "")], ["Account", rest.join(", ")], ["Came through", origin]]} />
      {answers.length > 0 && <Answers entries={answers} />}
      {notes.isError && <LoadError message="We couldn’t load notes right now." error={notes.error} onRetry={() => notes.refetch()} />}
      <Notes subject={{ applicationId: app.id }} name={app.full_name} notes={notesFor(notes.data, "application_id", app.id)} />
    </>
  );
}

function BookingBody({ booking: b, email }: { booking: AdminBooking; email: string | null }) {
  const payment = paymentText(b);
  const refundable = b.payment_status === "seated" || b.payment_status === "refund_failed";
  return (
    <>
      <Facts of={[["Day", formatDay(b.preferred_date)], ["Time", b.preferred_time], ["Email", email && <MailTo email={email} />], ["Payment", payment]]} />
      {b.notes && <Words>{b.notes}</Words>}
      {refundable && <p className="ahw-note">Declining doesn’t refund her. Refund session is in Headshot bookings.</p>}
    </>
  );
}

/** The item's decisions, at its foot. */
function Answer({ item, decide }: { item: WaitingItem; decide: WaitingDecisions }) {
  switch (item.kind) {
    case "applications": return <ApplicationDecisions app={item.row} decisions={decide.applications} />;
    case "inbox": return <Button size="compact" aria-label={`Archive the message from ${item.name}`} busy={decide.archive.pending} onClick={() => decide.archive.send(item, item.row.id)}>Archive</Button>;
    case "reviews": return <Button size="compact" aria-label={`Mark the review from ${item.name} as handled`} busy={decide.handled.pending} onClick={() => decide.handled.send(item, item.row.id)}>Mark handled</Button>;
    case "bookings": return <BookingDecisions booking={item.row} name={item.name} pending={decide.booking.pending} onDecide={(status) => decide.booking.send(item, { id: item.row.id, was: item.row.status, date: item.row.preferred_date, time: item.row.preferred_time }, status)} />;
    case "zoom": return <ZoomAnswer z={item.row} decide={decide.zoomFor(item, item.row.month)} />;
  }
}
