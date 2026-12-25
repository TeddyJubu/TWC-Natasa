// The RSVP panel. A signed-in member answers in one tap as herself (setMemberRsvp, her account's email); anyone else
// fills the form, and a later change proves "this is me" with the uid Cal returned, kept on this device. A full event
// offers its waitlist (event_waitlist, 0021), since Cal has none.
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Refusal } from "@/app/refusal";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { errorMessage } from "@/features/account/helpers";
import { setRsvpFn } from "@/features/events/fns";
import { calendarEntry, isEnded, isFull } from "./event-state";
import { EventAccessFacts, EventLocation } from "./events-ui";
import { setMemberWaitlistFn } from "./fns";
import {
  eventOf, forgetCount, forgetEndedRsvps, forgetRsvp, invalidateCal, noteForgotten, joinWaitlist, keepUntil, lastRsvp, memberEventRsvpQuery, refreshKeep,
  askForLink, rememberWaitlist, sendRsvp, storedRsvp, storeRsvp, forgetWaitlist, waitlistedHere, type LastRsvp,
} from "./queries";
import { GetTickets, TicketReturn } from "@/features/tickets/GetTickets";
import { checkRsvp, guestsWelcome, ticketsOnSale, ticketsSoon, MAX_PLUS_ONES, RSVP_PLACE_NAME, RSVP_STATUSES, type CalEvent, type OutsideRsvp, type RsvpStatus } from "./types";
import { AddToCalendar, OutsideRsvpLink } from "./ui";
import { Button, buttonClass, Changing, Choices, Field, Input, Loading, Notice, QueryGate, Stepper, TextButton, TextLink, Textarea } from "@/ui";

const STATUS_LABEL: Record<RsvpStatus, string> = { GOING: "Going", MAYBE: "Maybe", NOT_GOING: "Can’t go" };
const CONFIRMED: Record<RsvpStatus, string> = {
  GOING: "You’re going. See you there!",
  MAYBE: "You’re down as a maybe.",
  NOT_GOING: "Thanks for letting us know.",
};

/** The three answers, side by side; on a phone in thirds, so "Can’t go" never drops to a line of its own. */
const ANSWERS = "flex flex-wrap gap-2 max-sm:grid max-sm:grid-cols-3";

/** `closed`: answers that can't be taken now (Going, on a full event), shown but disabled. */
export function RsvpStatusSelector({ value, onChange, disabled, closed = [] }: {
  value: RsvpStatus; onChange: (status: RsvpStatus) => void; disabled?: boolean; closed?: readonly RsvpStatus[];
}) {
  const name = React.useId();
  return (
    <Choices
      name={name} type="radio" look="switch" legend="Your answer" disabled={disabled} value={[value]}
      options={RSVP_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s], disabled: closed.includes(s) }))}
      onValueChange={([s]) => { if (s) onChange(s as RsvpStatus); }}
    />
  );
}

/** What her answer came to, in the panel's big condensed words; a new answer fades in over the last (`Changing`). */
export const RsvpOutcome = ({ children }: { children: string }) =>
  <p className="font-display text-[32px] font-extrabold leading-none text-balance [font-stretch:75%]"><Changing>{children}</Changing></p>;

const WAITLISTED = "You’re on the waitlist.";
/** What happens next, as it does: a freed spot alerts the admins at once (alertOpenSpot), who add people first come first. */
const WAITLIST_NEXT = "If a spot opens, the host hears right away and adds people from the waitlist, first come, first served.";

/** Brings an outcome into view and puts focus on it, so a phone reader isn't left below a panel that just shrank. */
function reveal(el: HTMLElement | null) {
  if (!el) return;
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView?.({ behavior: still ? "auto" : "smooth", block: "nearest" });
  el.focus({ preventScroll: true });
}
/** How to join an online event: on a guest's own link's page (`/rsvp`), never beside the event's public page. */
export function WhereToJoin({ link }: { link: string }) {
  return (
    <div className="flex flex-col gap-1.5 border-t border-sb-ink pt-3">
      <span className="twc-eyebrow text-sb-ink">Where to join</span>
      <EventLocation location={link} join map />
    </div>
  );
}

/**
 * `link`: an online event's call link, shown to a guest who is going or a maybe on her own link's page. `emailed`: her
 * answer was just sent and a confirmation is on its way, with her link and, while she is coming, how to join (task E-15b).
 */
export function RsvpConfirmation({ event, rsvp, link, emailed, onChange }: {
  event: CalEvent; rsvp: LastRsvp; link?: string; emailed?: Emailed | null; onChange: () => void;
}) {
  const join = rsvp.status !== "NOT_GOING" ? link : undefined;
  return (
    <div className="flex flex-col gap-4">
      <RsvpOutcome>{CONFIRMED[rsvp.status]}</RsvpOutcome>
      <p className="text-sm break-words">
        {rsvp.name ? `${rsvp.name} · ` : ""}{rsvp.email}
        {rsvp.status === "GOING" && rsvp.plusOnes > 0 ? ` · bringing ${rsvp.plusOnes}` : ""}
      </p>
      {emailed && <p className="text-sm">{EMAILED(emailed.joining)}</p>}
      {join && <WhereToJoin link={join} />}
      {rsvp.status !== "NOT_GOING" && <AddToCalendar entry={calendarEntry(event, join)} />}
      <Button variant="outline" size="caps" className="w-fit" onClick={onChange}>Change my RSVP</Button>
    </div>
  );
}

/** What a guest is told once her answer is in: the call's details go only by email (owner's answer, question 10). */
/** Her answer's confirmation is on its way; `joining`, the server says, when it carries how to join. */
type Emailed = { joining: boolean };
const EMAILED = (joining: boolean) =>
  `We’ve emailed you a confirmation${joining ? " with how to join" : ""} and a link to change your answer.`;
const LINK_SENT = "If this email has answered this event, we’ve sent it a link to change the answer.";

/** A refusal to show; `waitlist` when it answered a waitlist sign-up, so Try again joins again instead of sending an RSVP. */
type Problem = { code: string; message: string; waitlist?: true };

export function RsvpForm({ event, initial, business, onSaved, onWaitlisted }: {
  event: CalEvent; initial?: LastRsvp; business?: string; onSaved: (rsvp: LastRsvp, message: string, emailed: Emailed | null) => void;
  onWaitlisted?: (email: string) => void;
}) {
  const queryClient = useQueryClient();
  // A full event can't take a Going, so a new answer starts on Maybe.
  const [status, setStatus] = React.useState<RsvpStatus>(initial?.status ?? (isFull(event) ? "MAYBE" : "GOING"));
  const [name, setName] = React.useState(initial?.name ?? "");
  const [email, setEmail] = React.useState(initial?.email ?? "");
  const [plusOnes, setPlusOnes] = React.useState(String(initial?.plusOnes ?? 0));
  const [note, setNote] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [problem, setProblem] = React.useState<Problem | null>(null);
  const [busy, setBusy] = React.useState(false);
  /** Which press the work in flight came from, so that one button says it is working and the rest only wait. */
  const [pending, setPending] = React.useState<RsvpStatus | "link" | "waitlist" | null>(null);
  const [linkSent, setLinkSent] = React.useState(false);
  // Each refused check moves focus to the first field it marked, instead of leaving it on the button.
  const form = React.useRef<HTMLFormElement>(null);
  const [checks, setChecks] = React.useState(0);
  // What she typed before this page's script arrived stays hers: it is read off the form the server drew.
  React.useLayoutEffect(() => {
    const drawn = form.current;
    if (initial || !drawn) return;
    const typed = (selector: string) => drawn.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)?.value ?? "";
    const chosen = RSVP_STATUSES.find((s) => s === typed("input[type=radio]:checked"));
    if (chosen) setStatus(chosen);
    if (typed("[autocomplete=name]")) setName(typed("[autocomplete=name]"));
    if (typed("[type=email]")) setEmail(typed("[type=email]"));
    if (typed("[type=number]")) setPlusOnes(typed("[type=number]"));
    if (typed("textarea")) setNote(typed("textarea"));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the page wakes up
  }, []);
  React.useEffect(() => {
    if (checks) form.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
  }, [checks]);
  // Someone already going can still change her answer; anyone else can't take Going on a full event.
  const fullForNew = isFull(event) && initial?.status !== "GOING";
  const raceFull = problem?.code === "EVENT_FULL";

  const submit = async (answer: RsvpStatus) => {
    if (busy) return;
    const raw = { name, email, status: answer, note, ...(answer === "GOING" ? { plusOnes: Number(plusOnes) } : { plusOnes: 0 }) };
    const checked = checkRsvp(raw);
    if (!checked.ok) {
      setErrors(checked.errors);
      setProblem({ code: "VALIDATION", message: "Please fix the highlighted fields." });
      setChecks((n) => n + 1);
      return;
    }
    setErrors({});
    setProblem(null);
    setBusy(true);
    setPending(answer);
    try {
      const rsvpUid = storedRsvp(event.uid, checked.value.email);
      // "Not you? Forget this device", here or in another tab, while it sends: nothing comes back to this device.
      // Leaving the page meanwhile is no forget, so the answer is still kept for her to change.
      const asked = forgetCount(event.uid);
      const saved = await sendRsvp(event.uid, { ...checked.value, ...(rsvpUid ? { rsvpUid } : {}), ...(business ? { business } : {}) });
      const rsvp: LastRsvp = { email: checked.value.email, name: checked.value.name, status: saved.status, plusOnes: saved.plusOnes ?? 0 };
      if (forgetCount(event.uid) !== asked) return;
      // The end first: nothing is kept on a device that can't also keep when to forget it.
      if (keepUntil(event.uid, event.endTime)) storeRsvp(event.uid, rsvp, saved.uid);
      // Going and Can't go take her off the waitlist, on the server and so on this device too.
      if (saved.status === "GOING" || (saved.status === "NOT_GOING" && waitlistedHere(event.uid) === rsvp.email.trim().toLowerCase())) forgetWaitlist(event.uid);
      void invalidateCal(queryClient);
      onSaved(rsvp, CONFIRMED[saved.status], saved.emailed ? { joining: !!saved.joining } : null);
    } catch (error) {
      const failure = error instanceof Refusal ? error : new Refusal("Something went wrong. Please try again.", 0, "UNAVAILABLE");
      const party = checked.value.plusOnes ?? 0;
      if (failure.code === "EVENT_FULL" && party > 0) {
        // Full for all of them may not be full for her: Going stays, at her guests, and only an answer of her own is told to wait.
        setStatus("GOING");
        setErrors({ plusOnes: "Bring fewer guests, or come on your own." });
        setProblem({ code: "PARTY_FULL", message: `There isn’t room left for you and ${party} ${party === 1 ? "guest" : "guests"}.` });
        setChecks((n) => n + 1);
        void invalidateCal(queryClient);
        return;
      }
      // A seat taken in the meantime closes Going, so the answer moves to Maybe, with the waitlist offered beside it.
      setStatus(failure.code === "EVENT_FULL" ? "MAYBE" : answer);
      setProblem({ code: failure.code, message: failure.message });
      if (failure.code === "RSVP_ELSEWHERE") void invalidateCal(queryClient);
    } finally {
      setBusy(false);
      setPending(null);
    }
  };

  /** RSVP_EXISTS: her link, sent to the address she typed; the answer is the same whether or not it has answered. */
  const sendLink = async () => {
    if (busy) return;
    setBusy(true);
    setPending("link");
    try {
      await askForLink(event.uid, { email: email.trim(), ...(business ? { business } : {}) });
      setLinkSent(true);
      setProblem({ code: "LINK_SENT", message: LINK_SENT });
    } catch (error) {
      const failure = error instanceof Refusal ? error : new Refusal("Something went wrong. Please try again.", 0, "UNAVAILABLE");
      // Its own refusal (too many tries, no answer), with the button kept to try again.
      setProblem({ code: "LINK_FAILED", message: failure.message });
    } finally {
      setBusy(false);
      setPending(null);
    }
  };

  /** Name and email only: the waitlist keeps no answer, guests or note. */
  const waitlist = async () => {
    if (busy) return;
    const checked = checkRsvp({ name, email, status: "MAYBE" });
    if (!checked.ok) {
      setErrors({ ...(checked.errors.name ? { name: checked.errors.name } : {}), ...(checked.errors.email ? { email: checked.errors.email } : {}) });
      setProblem({ code: "VALIDATION", message: "Add your name and email to join the waitlist." });
      setChecks((n) => n + 1);
      return;
    }
    setErrors({});
    setProblem(null);
    setBusy(true);
    setPending("waitlist");
    try {
      const asked = forgetCount(event.uid);
      await joinWaitlist(event.uid, { name: checked.value.name, email: checked.value.email, ...(business ? { business } : {}) });
      if (forgetCount(event.uid) !== asked) return;
      if (keepUntil(event.uid, event.endTime)) rememberWaitlist(event.uid, checked.value.email);
      void invalidateCal(queryClient);
      onWaitlisted?.(checked.value.email);
    } catch (error) {
      const failure = error instanceof Refusal ? error : new Refusal("Something went wrong. Please try again.", 0, "UNAVAILABLE");
      setProblem({ code: failure.code, message: failure.message, waitlist: true });
      if (failure.code === "RSVP_ELSEWHERE") void invalidateCal(queryClient);
    } finally {
      setBusy(false);
      setPending(null);
    }
  };
  const offerWaitlist = !!onWaitlisted;
  const sendLabel = initial ? "Update my RSVP" : "Send my RSVP";

  return (
    <form method="post" ref={form} noValidate className="flex flex-col gap-5" aria-label={`RSVP to ${event.title}`} onSubmit={(e) => { e.preventDefault(); void submit(status); }}>
      <RsvpStatusSelector
        value={status} onChange={(s) => { setStatus(s); setProblem(null); }} disabled={busy} closed={fullForNew || raceFull ? ["GOING"] : []}
      />
      <Field label="Your name" required error={errors.name} announce={false}>
        <Input autoComplete="name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      {/* A changed address would be a second guest, not this answer changed (audit A-34): it stays as it was sent. */}
      <Field label="Email" required error={errors.email} announce={false} hint={initial ? "Your answer stays with this address. Not you? Forget this device below." : "Only the host sees this."}>
        <Input
          type="email" autoComplete="email" maxLength={254} value={email} locked={!!initial}
          onChange={(e) => { if (!initial) { setEmail(e.target.value); if (linkSent) { setLinkSent(false); setProblem(null); } } }}
        />
      </Field>
      {status === "GOING" && (
        <Field label="Guests you’re bringing" error={errors.plusOnes} announce={false} className="flex-row flex-wrap items-center justify-between [&>.ui-line]:basis-full">
          <Stepper min={0} max={MAX_PLUS_ONES} value={plusOnes} onValue={setPlusOnes} />
        </Field>
      )}
      <Field label="Note for the host" error={errors.note} announce={false}>
        <Textarea maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {/* A refusal is announced (and shakes once) as it arrives; "we've sent it" is read when she pauses. */}
      {problem && (
        <Notice tone={problem.code === "LINK_SENT" ? "ok" : "danger"} className="items-start gap-3">
          <p>{problem.code === "RSVP_EXISTS" && !linkSent ? "This email has already RSVP’d. Use the link in the email we sent you to change it, or use a different email." : problem.message}</p>
          {(problem.code === "RSVP_EXISTS" || problem.code === "LINK_FAILED") && !linkSent && (
            <Button variant="outline" size="caps" busy={busy && pending === "link"} busyLabel="Sending…" disabled={busy && pending !== "link"} onClick={() => void sendLink()}>Email me my link</Button>
          )}
          {problem.code === "EVENT_FULL" && (
            <div className="flex flex-wrap gap-2">
              {offerWaitlist && <Button size="caps" busy={busy && pending === "waitlist"} busyLabel="Joining…" disabled={busy && pending !== "waitlist"} onClick={() => void waitlist()}>Join the waitlist</Button>}
              <Button variant="outline" size="caps" busy={busy && pending === "MAYBE"} busyLabel="Sending…" disabled={busy && pending !== "MAYBE"} onClick={() => void submit("MAYBE")}>Put me down as a maybe</Button>
            </div>
          )}
          {problem.code === "SPOTS_OPEN" && (
            <Button variant="outline" size="caps" busy={busy && pending === "GOING"} busyLabel="Sending…" disabled={busy && pending !== "GOING"} onClick={() => void submit("GOING")}>RSVP as going</Button>
          )}
          {(problem.code === "NETWORK" || problem.code === "UNAVAILABLE" || problem.code === "INTERNAL") && (
            <Button variant="outline" size="caps" busy={busy} busyLabel="Trying…" onClick={() => void (problem.waitlist ? waitlist() : submit(status))}>Try again</Button>
          )}
        </Notice>
      )}
      {/* On a full event the waitlist is the main way in, as on the member's panel; the RSVP (a maybe) comes second. */}
      <div className="flex flex-wrap gap-3">
        {fullForNew && offerWaitlist && !raceFull ? (
          <>
            <Button busy={busy && pending === "waitlist"} busyLabel="Joining…" disabled={busy && pending !== "waitlist"} onClick={() => void waitlist()}>Join the waitlist</Button>
            <Button type="submit" variant="outline" busy={busy && pending !== "waitlist"} busyLabel="Sending…" disabled={busy && pending === "waitlist"}>{sendLabel}</Button>
          </>
        ) : <Button type="submit" className="grow" busy={busy} busyLabel={pending === "waitlist" ? "Joining…" : "Sending…"}>{sendLabel}</Button>}
      </div>
      {/* Says it is on its way without moving focus; the outcome is the notice above, or the confirmation that replaces the form. */}
      <p role="status" aria-live="polite" className="sr-only">{busy ? "Sending your RSVP" : ""}</p>
    </form>
  );
}

/**
 * `checking` while the page still asks who is looking, so a member never sees the guest form flash first. `signedIn`
 * false (known to be signed out) adds a way in for a member who hasn't logged in.
 */
export function RsvpPanel({ event, business, member = false, checking = false, signedIn, ticket }: {
  event: CalEvent; business?: string; member?: boolean; checking?: boolean; signedIn?: boolean; ticket?: string;
}) {
  const closed = event.status === "CANCELLED" ? "This event has been cancelled." : isEnded(event) ? "This event has ended." : null;
  const insider = member && !business;
  // A form (or a tapped answer) that turns into the outside button takes focus with it: keep the reader in the panel.
  const panel = React.useRef<HTMLElement>(null);
  const elsewhere = !!event.rsvp;
  // What a guest's device kept for an event goes once the event is over, this one and any other (audit A-34).
  const ended = isEnded(event);
  React.useEffect(() => {
    if (ended) forgetRsvp(event.uid);
    else refreshKeep(event.uid, event.endTime);
    forgetEndedRsvps();
  }, [event.uid, event.endTime, ended]);
  const was = React.useRef(elsewhere);
  React.useEffect(() => {
    if (elsewhere && !was.current && document.activeElement === document.body) panel.current?.focus({ preventScroll: true });
    was.current = elsewhere;
  }, [elsewhere]);
  return (
    // tabIndex: the page's early "RSVP" button on small screens moves focus here.
    <aside ref={panel} id="rsvp" tabIndex={-1} aria-labelledby="rsvp-title" className="twc-card twc-rsvp flex w-full flex-col gap-5 self-start outline-none lg:sticky lg:top-[calc(var(--twc-header-h)_+_16px)]">
      <h2 id="rsvp-title" className="twc-h3">{event.status === "CANCELLED" ? "Cancelled" : isEnded(event) ? "Ended" : "Are you coming?"}</h2>
      {!closed && <EventAccessFacts event={event} visitor={!checking && !insider} />}
      {/* Members answer through her account on the club's own calendar; another business's event takes the form. */}
      {/* Back from Stripe's page (SYE-79): how her ticket stands, even once sales have closed or the event has ended. */}
      {ticket && !business ? <TicketReturn ticket={ticket} />
        : closed ? <p>{closed}</p>
        // Tickets sold here (SYE-79): buying is the RSVP.
        : ticketsOnSale(event.access) && !business ? (checking ? <Loading /> : insider ? <MemberTicket event={event} /> : <TicketSale event={event} signedIn={signedIn === true} />)
        // Ticketed (SYE-54): nobody answers until tickets exist; the facts above say so.
        : ticketsSoon(event.access) ? (checking ? null : insider ? <EarlierAnswer event={event} /> : signedIn === false && !business ? <MembersLogIn slug={event.slug} /> : null)
        : event.rsvp && (insider || guestsWelcome(event.access)) ? <OutsideRsvpPanel key={event.rsvp.url} title={event.title} rsvp={event.rsvp} />
        : checking ? <Loading />
        // A members' event has no way in for a visitor but joining: no guest form, and no outside RSVP link either.
        : !insider && !guestsWelcome(event.access) ? (signedIn === false && !business ? <MembersLogIn slug={event.slug} /> : null)
        : event.rsvp ? <OutsideRsvpPanel key={event.rsvp.url} title={event.title} rsvp={event.rsvp} />
        : insider ? <MemberRsvp event={event} />
        : <GuestRsvp event={event} business={business} memberHint={signedIn === false && !business} />}
    </aside>
  );
}

/** Buying a ticket here, until the seats are gone: a full event is refused at the payment page, so it isn't offered. */
function TicketSale({ event, signedIn }: { event: CalEvent; signedIn: boolean }) {
  return isFull(event) ? <p>This event is sold out.</p> : <GetTickets event={event} signedIn={signedIn} />;
}

/** A member's side of a ticketed event: her ticket once she has one (going again after a Can't go costs nothing more), else the sale. */
function MemberTicket({ event }: { event: CalEvent }) {
  const queryClient = useQueryClient();
  const mine = useQuery(memberEventRsvpQuery(event.uid));
  const again = useMutation({
    mutationFn: () => setRsvpFn({ data: { eventId: event.uid, status: "GOING" } }),
    onSettled: () => invalidateCal(queryClient),
  });
  return (
    <QueryGate query={mine} what="your ticket">
      {(data) => {
        if (!data) return <Loading>Loading your ticket…</Loading>;
        if (!data.ticket) return <EarlierAnswer event={event}><TicketSale event={event} signedIn /></EarlierAnswer>;
        const out = data.status === "NOT_GOING";
        return (
          <div className="flex flex-col gap-4">
            <RsvpOutcome>{out ? "You said you can’t go." : data.status === "GOING" ? CONFIRMED.GOING : "You have a ticket."}</RsvpOutcome>
            <p className="text-sm">{!out ? "Your ticket is paid for." : isFull(event) ? "Your ticket is paid for, but your seat was taken and this event is full now." : "Your ticket is still paid for, so you can take your seat again."}</p>
            {out && !isFull(event) && <Button className="w-fit" busy={again.isPending} busyLabel="Saving…" onClick={() => again.mutate()}>I can go after all</Button>}
            {!out && <AddToCalendar entry={calendarEntry(event)} />}
            {again.isError && <Notice tone="danger">{errorMessage(again.error)}</Notice>}
          </div>
        );
      }}
    </QueryGate>
  );
}

/**
 * A member's answer from before the event was ticketed: it stands, with its way out, and someone Going is offered no
 * ticket on top (`children`, the sale). Nothing but the sale for a member who gave none, or can't go.
 */
function EarlierAnswer({ event, children }: { event: CalEvent; children?: React.ReactNode }) {
  const queryClient = useQueryClient();
  const mine = useQuery(memberEventRsvpQuery(event.uid));
  const box = React.useRef<HTMLDivElement>(null);
  const land = useFocusLanding();
  const out = useMutation({
    mutationFn: () => setRsvpFn({ data: { eventId: event.uid, status: "NOT_GOING" } }),
    onSuccess: () => land(() => box.current),
    onSettled: () => invalidateCal(queryClient),
  });
  // A ticket she paid for stays hers when online sales are switched off.
  if (!children && mine.data?.ticket) return <MemberTicket event={event} />;
  const status = mine.data?.status;
  const refund = mine.data?.refund;
  const coming = status === "GOING" || status === "MAYBE";
  return (
    <div ref={box} tabIndex={-1} className="flex flex-col gap-4 outline-none empty:hidden">
      {/* Can't go is also what a refund leaves in Cal, so it is hers only when she just said it. */}
      {status && <RsvpOutcome>{coming ? refund ? "Your refund" : CONFIRMED[status] : out.isSuccess ? "You said you can’t go." : "You’re not on the list for this event."}</RsvpOutcome>}
      {coming && (
        <>
          <p className="text-sm">{refund === "under_way" ? "Your ticket is being refunded. Once the refund has gone through you’re off the list, and we’ll email you."
            : refund === "failed" ? "We’re refunding your ticket, but the refund didn’t go through and we’re looking into it. Questions? Write to info@thewomenscollective.club."
            : "You’re on the list without a ticket, and your answer stands."}</p>
          {!refund && <Button variant="outline" className="w-fit" busy={out.isPending} busyLabel="Saving…" onClick={() => out.mutate()}>I can’t go</Button>}
          {!refund && <AddToCalendar entry={calendarEntry(event)} />}
        </>
      )}
      {out.isError && <Notice tone="danger">{errorMessage(out.error)}</Notice>}
      {status !== "GOING" && children}
    </div>
  );
}

function MembersLogIn({ slug }: { slug: string }) {
  return <p className="text-sm">Member? <TextLink to="/auth" search={{ next: `/events/${slug}` }}>Log in</TextLink> to answer.</p>;
}

/** RSVPs are on Partiful or Luma: one way there. Luma's own form can open here, but nothing of it loads before the tap. */
export function OutsideRsvpPanel({ title, rsvp }: { title: string; rsvp: OutsideRsvp }) {
  const [open, setOpen] = React.useState(false);
  const frame = React.useRef<HTMLIFrameElement>(null);
  React.useEffect(() => { if (open) frame.current?.focus(); }, [open]);
  const name = RSVP_PLACE_NAME[rsvp.place];
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">RSVPs for this event are on {name}.</p>
      {rsvp.lumaId && open && (
        <iframe
          ref={frame} title={`RSVP to ${title} on Luma`} src={`https://luma.com/embed/event/${rsvp.lumaId}/simple`}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
          className="h-[480px] w-full border border-sb-ink bg-sb-paper"
        />
      )}
      <div className="flex flex-wrap gap-3">
        {rsvp.lumaId && !open && <Button onClick={() => setOpen(true)}>RSVP here</Button>}
        <OutsideRsvpLink rsvp={rsvp} title={title} label={rsvp.lumaId ? "Open in Luma" : undefined} className={buttonClass({ variant: rsvp.lumaId ? "outline" : "primary" })} />
      </div>
      {rsvp.lumaId && !open && <p className="text-sm">“RSVP here” loads Luma’s form on this page.</p>}
    </div>
  );
}

function GuestRsvp({ event, business, memberHint = false }: { event: CalEvent; business?: string; memberHint?: boolean }) {
  const [saved, setSaved] = React.useState<LastRsvp | undefined>(undefined);
  const [waiting, setWaiting] = React.useState<string | undefined>(undefined);
  // Whether the answer on screen was just sent, so its confirmation email is on the way.
  const [emailed, setEmailed] = React.useState<Emailed | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [announce, setAnnounce] = React.useState("");
  // After a send the form gives way to a short outcome; focus (and, on a phone, the screen) follows it there.
  const outcome = React.useRef<HTMLDivElement>(null);
  const [sent, setSent] = React.useState(0);
  React.useEffect(() => { if (sent) reveal(outcome.current); }, [sent]);
  React.useEffect(() => {
    setSaved(lastRsvp(event.uid));
    setWaiting(waitlistedHere(event.uid));
  }, [event.uid]);
  // A call link kept on this device by an older page goes: the details live only in her email now (task E-15b).
  React.useEffect(() => {
    try {
      window.localStorage.removeItem(`twc-rsvp-link:${event.uid}`);
    } catch {
      // Blocked storage kept nothing.
    }
  }, [event.uid]);
  const [resets, setResets] = React.useState(0);
  // Forgotten in another tab: this one lets go of what it shows too, and of any answer still on its way.
  React.useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && (e.newValue !== null || eventOf(e.key) !== event.uid)) return;
      if (lastRsvp(event.uid) || waitlistedHere(event.uid)) return;
      noteForgotten(event.uid);
      setSaved(undefined);
      setWaiting(undefined);
      setEmailed(null);
      setEditing(false);
      setResets((n) => n + 1); // a form left open starts empty, not with what was typed into it
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [event.uid]);
  const forget = () => {
    forgetRsvp(event.uid);
    setSaved(undefined);
    setWaiting(undefined);
    setEmailed(null);
    setEditing(false);
    setAnnounce("This device no longer keeps your RSVP.");
    setForgot((n) => n + 1);
  };
  // The button goes with what it forgot: focus moves to the empty form's name field.
  const fresh = React.useRef<HTMLDivElement>(null);
  const [forgot, setForgot] = React.useState(0);
  React.useEffect(() => { if (forgot) fresh.current?.querySelector<HTMLElement>("input:not([type='radio'])")?.focus(); }, [forgot]);
  const full = isFull(event);
  return (
    <>
      {waiting && !editing && saved?.status !== "GOING" ? (
        <div ref={outcome} tabIndex={-1} className="scroll-my-5 flex flex-col gap-4 outline-none">
          <RsvpOutcome>{WAITLISTED}</RsvpOutcome>
          <p className="text-sm">{waiting}</p>
          <p className="text-sm">{WAITLIST_NEXT} If you’ve been given a place since, the email that says so has your RSVP.</p>
          <Button variant="outline" size="caps" className="w-fit" onClick={() => { setEditing(true); setAnnounce(""); }}>Change my RSVP</Button>
        </div>
      ) : saved && !editing ? (
        <div ref={outcome} tabIndex={-1} className="scroll-my-5 outline-none">
          <RsvpConfirmation event={event} rsvp={saved} emailed={emailed} onChange={() => { setEditing(true); setAnnounce(""); }} />
        </div>
      ) : (
        <div ref={fresh} className="contents">
          {memberHint && <p className="text-sm">Member? <TextLink to="/auth" search={{ next: `/events/${event.slug}` }}>Log in</TextLink> to answer in one tap.</p>}
          {full && !saved && <p className="text-sm">This event is full. Join the waitlist, or say maybe.</p>}
          <RsvpForm
            key={`${saved ? `${saved.email}-${saved.status}` : "new"}-${resets}`} event={event} initial={saved} business={business}
            onSaved={(rsvp, message, sentMail) => { setSaved(rsvp); setWaiting(waitlistedHere(event.uid)); setEmailed(sentMail); setEditing(false); setAnnounce(message); setSent((n) => n + 1); }}
            onWaitlisted={(email) => { setWaiting(email); setEditing(false); setAnnounce(WAITLISTED); setSent((n) => n + 1); }}
          />
        </div>
      )}
      {(saved || waiting) && (
        <TextButton look="quiet" className="w-fit text-sm" onClick={forget}>Not you? Forget this device</TextButton>
      )}
      <p role="status" aria-live="polite" className="sr-only">{announce}</p>
    </>
  );
}

/** One tap per answer, saved as her; her current answer is read from Cal, so it is the same on every device. */
function MemberRsvp({ event }: { event: CalEvent }) {
  const queryClient = useQueryClient();
  const mine = useQuery(memberEventRsvpQuery(event.uid));
  const [problem, setProblem] = React.useState<string | null>(null);
  const [announce, setAnnounce] = React.useState("");
  const done = (message: string) => {
    setProblem(null);
    setAnnounce(message);
    return invalidateCal(queryClient);
  };
  const fail = (error: unknown) => {
    setAnnounce("");
    setProblem((error as Error | null)?.message || "Something went wrong. Please try again.");
    void invalidateCal(queryClient); // it may have changed: a full event, or one that moved its RSVPs
  };
  const answer = useMutation({
    mutationFn: (status: RsvpStatus) => setRsvpFn({ data: { eventId: event.uid, status } }),
    onSuccess: (_saved, status) => done(CONFIRMED[status]),
    onError: fail,
  });
  const wait = useMutation({
    mutationFn: (on: boolean) => setMemberWaitlistFn({ data: { eventId: event.uid, on } }),
    onSuccess: (_saved, on) => done(on ? WAITLISTED : "You’ve left the waitlist."),
    onError: fail,
  });
  const busy = answer.isPending || wait.isPending;
  // A failed refetch keeps the answer already shown; only a first read that fails asks to try again.
  return (
    <QueryGate query={mine} what="your RSVP">
      {(data) => {
        if (!data) return <Loading>Loading your RSVP…</Loading>; // no answer yet from a read that is starting over
        const { status, plusOnes, waitlisted } = data;
        const full = isFull(event) && status !== "GOING";
        return (
          <div className="flex flex-col gap-4">
            <RsvpOutcome>
              {status && status !== "NOT_GOING" ? CONFIRMED[status] : waitlisted ? WAITLISTED : status ? CONFIRMED[status] : full ? "This event is full." : "Tap your answer."}
            </RsvpOutcome>
            {status === "GOING" && plusOnes > 0 && <p className="text-sm">Bringing {plusOnes}. If you change your answer, the {plusOnes === 1 ? "place for your guest goes" : `places for your ${plusOnes} guests go`} with it.</p>}
            {waitlisted && status !== "GOING" && <p className="text-sm">{WAITLIST_NEXT}</p>}
            <div role="group" aria-label="Your answer" className={ANSWERS}>
              {RSVP_STATUSES.map((s) => (
                // The answer being saved shows it is working; the other two wait (and Going stays shut on a full event).
                <Button
                  key={s} variant={status === s ? "primary" : "outline"} aria-pressed={status === s} className="max-sm:px-1"
                  busy={answer.isPending && answer.variables === s} disabled={(busy && !(answer.isPending && answer.variables === s)) || (s === "GOING" && full)}
                  onClick={() => answer.mutate(s)}
                >
                  {STATUS_LABEL[s]}
                </Button>
              ))}
            </div>
            {/* Her place outlasts the event being full: a freed spot leaves her on the list until she leaves it or goes. */}
            {status !== "GOING" && (waitlisted ? (
              <Button variant="outline" className="w-fit" busy={wait.isPending} busyLabel="Leaving…" disabled={answer.isPending} onClick={() => wait.mutate(false)}>Leave the waitlist</Button>
            ) : full && (
              <Button className="w-fit" busy={wait.isPending} busyLabel="Joining…" disabled={answer.isPending} onClick={() => wait.mutate(true)}>Join the waitlist</Button>
            ))}
            {(status === "GOING" || status === "MAYBE") && <AddToCalendar entry={calendarEntry(event)} />}
            {problem && <Notice tone="danger">{problem}</Notice>}
            <p role="status" aria-live="polite" className="sr-only">{busy ? "Saving your answer" : announce}</p>
          </div>
        );
      }}
    </QueryGate>
  );
}
