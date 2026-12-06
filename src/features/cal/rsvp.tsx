// The RSVP panel. A signed-in member answers in one tap as herself (setMemberRsvp, her account's email); anyone else
// fills the form, and a later change proves "this is me" with the uid Cal returned, kept on this device. A full event
// offers its waitlist (event_waitlist, 0021), since Cal has none.
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { Refusal } from "@/app/refusal";
import { setRsvpFn } from "@/features/events/fns";
import { isEnded, isFull } from "./event-state";
import { CapacityBar, EventLocation } from "./events-ui";
import { setMemberWaitlistFn } from "./fns";
import {
  eventOf, forgetCount, forgetEndedRsvps, forgetRsvp, invalidateCal, noteForgotten, joinWaitlist, keepUntil, lastRsvp, memberEventRsvpQuery, refreshKeep,
  rememberWaitlist, sendRsvp, storedRsvp, storeRsvp, waitlistedHere, type LastRsvp,
} from "./queries";
import { checkRsvp, MAX_PLUS_ONES, RSVP_PLACE_NAME, RSVP_STATUSES, type CalEvent, type OutsideRsvp, type RsvpStatus } from "./types";
import { AddToCalendar, FormField, OutsideRsvpLink } from "./ui";

const STATUS_LABEL: Record<RsvpStatus, string> = { GOING: "Going", MAYBE: "Maybe", NOT_GOING: "Can’t go" };
const CONFIRMED: Record<RsvpStatus, string> = {
  GOING: "You’re going. See you there!",
  MAYBE: "You’re down as a maybe.",
  NOT_GOING: "Thanks for letting us know.",
};

/** `closed`: answers that can't be taken now (Going, on a full event), shown but disabled. */
export function RsvpStatusSelector({ value, onChange, disabled, closed = [] }: {
  value: RsvpStatus; onChange: (status: RsvpStatus) => void; disabled?: boolean; closed?: readonly RsvpStatus[];
}) {
  const name = React.useId();
  return (
    <fieldset className="flex flex-col gap-2.5" disabled={disabled}>
      <legend className="twc-label mb-2">Your answer</legend>
      <div className="flex flex-wrap gap-2">
        {RSVP_STATUSES.map((s) => (
          <label key={s} className="twc-choice">
            <input type="radio" name={name} value={s} checked={value === s} disabled={closed.includes(s)} onChange={() => onChange(s)} className="sr-only" />
            {STATUS_LABEL[s]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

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
/**
 * A guest's call link, as the server gave it with her Going or Maybe (the page only says "Online"), kept on this
 * device beside her answer so a reload still has it; a Can't go forgets it. It is kept with the event's `joinKey` and
 * shown again only while the event still carries that key: once an admin changes the place, the old link is dropped.
 */
type JoinLink = { link: string; key: string };
const linkKey = (eventUid: string) => `twc-rsvp-link:${eventUid}`;
function storedLink(event: Pick<CalEvent, "uid" | "joinKey">): JoinLink | undefined {
  try {
    const raw = window.localStorage.getItem(linkKey(event.uid));
    const kept = raw ? (JSON.parse(raw) as Partial<JoinLink>) : null;
    if (kept?.link && kept.key && kept.key === event.joinKey) return { link: kept.link, key: kept.key };
    if (raw) window.localStorage.removeItem(linkKey(event.uid));
    return undefined;
  } catch {
    return undefined;
  }
}
function storeLink(eventUid: string, join: JoinLink | undefined) {
  try {
    if (join) window.localStorage.setItem(linkKey(eventUid), JSON.stringify(join));
    else window.localStorage.removeItem(linkKey(eventUid));
  } catch {
    // Private windows can refuse; the answer on screen still shows it.
  }
}
function WhereToJoin({ link }: { link: string }) {
  return (
    <div className="flex flex-col gap-1.5 border-t border-sb-ink pt-3">
      <span className="twc-eyebrow text-sb-ink">Where to join</span>
      <EventLocation location={link} join map />
    </div>
  );
}

const calendarEntry = (event: CalEvent, link?: string) => ({
  // The place and how to join both: a hybrid event's address stays beside the call's link.
  uid: event.uid, title: event.title, description: event.description,
  location: [event.location, link ?? event.joinDetails].filter((part, i, all) => part && all.indexOf(part) === i).join(" · ") || null,
  startTime: event.startTime, endTime: event.endTime,
  url: typeof window === "undefined" ? undefined : `${window.location.origin}/events/${encodeURIComponent(event.slug)}`,
});

/** `link`: an online event's call link, shown here to a guest who is going or a maybe. */
export function RsvpConfirmation({ event, rsvp, link, onChange }: { event: CalEvent; rsvp: LastRsvp; link?: string; onChange: () => void }) {
  const join = rsvp.status !== "NOT_GOING" ? link : undefined;
  return (
    <div className="flex flex-col gap-4">
      <p className="font-display text-[32px] font-extrabold leading-none [font-stretch:75%]">{CONFIRMED[rsvp.status]}</p>
      <p className="text-sm">
        {rsvp.name ? `${rsvp.name} · ` : ""}{rsvp.email}
        {rsvp.status === "GOING" && rsvp.plusOnes > 0 ? ` · bringing ${rsvp.plusOnes}` : ""}
      </p>
      {join && <WhereToJoin link={join} />}
      {rsvp.status !== "NOT_GOING" && <AddToCalendar entry={calendarEntry(event, join)} />}
      <button type="button" className="twc-btn twc-btn--outline twc-btn--sm w-fit" onClick={onChange}>Change my RSVP</button>
    </div>
  );
}

/** A refusal to show; `waitlist` when it answered a waitlist sign-up, so Try again joins again instead of sending an RSVP. */
type Problem = { code: string; message: string; waitlist?: true };

export function RsvpForm({ event, initial, business, onSaved, onWaitlisted }: {
  event: CalEvent; initial?: LastRsvp; business?: string; onSaved: (rsvp: LastRsvp, message: string, link?: JoinLink) => void;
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
  // Each refused check moves focus to the first field it marked, instead of leaving it on the button.
  const form = React.useRef<HTMLFormElement>(null);
  const [checks, setChecks] = React.useState(0);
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
    try {
      const rsvpUid = storedRsvp(event.uid, checked.value.email);
      // "Not you? Forget this device", here or in another tab, while it sends: nothing comes back to this device.
      // Leaving the page meanwhile is no forget, so the answer is still kept for her to change.
      const asked = forgetCount(event.uid);
      const saved = await sendRsvp(event.uid, { ...checked.value, ...(rsvpUid ? { rsvpUid } : {}), ...(business ? { business } : {}) });
      const rsvp: LastRsvp = { email: checked.value.email, name: checked.value.name, status: saved.status, plusOnes: saved.plusOnes ?? 0 };
      if (forgetCount(event.uid) !== asked) return;
      const link = saved.status !== "NOT_GOING" && saved.location && saved.joinKey ? { link: saved.location, key: saved.joinKey } : undefined;
      // The end first: nothing is kept on a device that can't also keep when to forget it.
      if (keepUntil(event.uid, event.endTime)) {
        storeRsvp(event.uid, rsvp, saved.uid);
        storeLink(event.uid, link);
      }
      void invalidateCal(queryClient);
      onSaved(rsvp, CONFIRMED[saved.status], link);
    } catch (error) {
      const failure = error instanceof Refusal ? error : new Refusal("Something went wrong. Please try again.", 0, "UNAVAILABLE");
      // A seat taken in the meantime closes Going, so the answer moves to Maybe, with the waitlist offered beside it.
      setStatus(failure.code === "EVENT_FULL" ? "MAYBE" : answer);
      setProblem({ code: failure.code, message: failure.message });
      if (failure.code === "RSVP_ELSEWHERE") void invalidateCal(queryClient);
    } finally {
      setBusy(false);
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
    }
  };
  const offerWaitlist = !!onWaitlisted;
  const sendLabel = busy ? "Sending…" : initial ? "Update my RSVP" : "Send my RSVP";

  return (
    <form ref={form} noValidate className="flex flex-col gap-5" aria-label={`RSVP to ${event.title}`} onSubmit={(e) => { e.preventDefault(); void submit(status); }}>
      <RsvpStatusSelector
        value={status} onChange={(s) => { setStatus(s); setProblem(null); }} disabled={busy} closed={fullForNew || raceFull ? ["GOING"] : []}
      />
      <FormField label="Your name" required error={errors.name}>
        {(p) => <input {...p} className="twc-input" autoComplete="name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />}
      </FormField>
      {/* A changed address would be a second guest, not this answer changed (audit A-34): it stays as it was sent. */}
      <FormField label="Email" required error={errors.email} hint={initial ? "Your answer stays with this address. Not you? Forget this device below." : "Only the host sees this."}>
        {(p) => (
          <input
            {...p} type="email" className="twc-input" autoComplete="email" maxLength={254} value={email} readOnly={!!initial}
            onChange={(e) => { if (!initial) setEmail(e.target.value); }}
          />
        )}
      </FormField>
      {status === "GOING" && (
        <FormField label="Guests you’re bringing" error={errors.plusOnes}>
          {(p) => <input {...p} type="number" inputMode="numeric" min={0} max={MAX_PLUS_ONES} className="twc-input" value={plusOnes} onChange={(e) => setPlusOnes(e.target.value)} />}
        </FormField>
      )}
      <FormField label="Note for the host" error={errors.note}>
        {(p) => <textarea {...p} className="twc-input" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />}
      </FormField>
      {problem && (
        <div className="twc-notice twc-notice--danger flex flex-col items-start gap-3">
          <p>{problem.code === "RSVP_EXISTS" ? "This email has already RSVP’d from another device. Open the page there to change it, or use a different email." : problem.message}</p>
          {problem.code === "EVENT_FULL" && (
            <div className="flex flex-wrap gap-2">
              {offerWaitlist && <button type="button" className="twc-btn twc-btn--sm" disabled={busy} onClick={() => void waitlist()}>Join the waitlist</button>}
              <button type="button" className="twc-btn twc-btn--outline twc-btn--sm" disabled={busy} onClick={() => void submit("MAYBE")}>Put me down as a maybe</button>
            </div>
          )}
          {problem.code === "SPOTS_OPEN" && (
            <button type="button" className="twc-btn twc-btn--outline twc-btn--sm" disabled={busy} onClick={() => void submit("GOING")}>RSVP as going</button>
          )}
          {(problem.code === "NETWORK" || problem.code === "UNAVAILABLE" || problem.code === "INTERNAL") && (
            <button type="button" className="twc-btn twc-btn--outline twc-btn--sm" disabled={busy} onClick={() => void (problem.waitlist ? waitlist() : submit(status))}>Try again</button>
          )}
        </div>
      )}
      {/* On a full event the waitlist is the main way in, as on the member's panel; the RSVP (a maybe) comes second. */}
      <div className="flex flex-wrap gap-3">
        {fullForNew && offerWaitlist && !raceFull ? (
          <>
            <button type="button" className="twc-btn w-fit" disabled={busy} onClick={() => void waitlist()}>Join the waitlist</button>
            <button type="submit" className="twc-btn twc-btn--outline w-fit" disabled={busy}>{sendLabel}</button>
          </>
        ) : <button type="submit" className="twc-btn w-fit" disabled={busy}>{sendLabel}</button>}
      </div>
      {/* Announces every outcome, including refusals, without moving focus. */}
      <p role="status" aria-live="polite" className="sr-only">{busy ? "Sending your RSVP" : problem?.message ?? ""}</p>
    </form>
  );
}

/**
 * `checking` while the page still asks who is looking, so a member never sees the guest form flash first. `signedIn`
 * false (known to be signed out) adds a way in for a member who hasn't logged in.
 */
export function RsvpPanel({ event, business, member = false, checking = false, signedIn }: {
  event: CalEvent; business?: string; member?: boolean; checking?: boolean; signedIn?: boolean;
}) {
  const closed = event.status === "CANCELLED" ? "This event has been cancelled." : isEnded(event) ? "This event has ended." : null;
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
    <aside ref={panel} id="rsvp" tabIndex={-1} aria-labelledby="rsvp-title" className="twc-card flex flex-col gap-5 self-start bg-sb-cream outline-none lg:sticky lg:top-[calc(var(--twc-header-h)_+_16px)]">
      <h2 id="rsvp-title" className="twc-h3">{event.status === "CANCELLED" ? "Cancelled" : isEnded(event) ? "Ended" : "Are you coming?"}</h2>
      {event.status !== "CANCELLED" && !isEnded(event) && <CapacityBar event={event} />}
      {/* Members answer through her account on the club's own calendar; another business's event takes the form. */}
      {closed ? <p>{closed}</p> : event.rsvp ? <OutsideRsvpPanel key={event.rsvp.url} title={event.title} rsvp={event.rsvp} />
        : checking ? <p role="status" className="text-sm">Loading…</p> : member && !business ? <MemberRsvp event={event} />
        : <GuestRsvp event={event} business={business} memberHint={signedIn === false && !business} />}
    </aside>
  );
}

/** RSVPs are on Partiful or Luma: one way there. Luma's own form can open here, but nothing of it loads before the tap. */
function OutsideRsvpPanel({ title, rsvp }: { title: string; rsvp: OutsideRsvp }) {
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
        {rsvp.lumaId && !open && <button type="button" className="twc-btn" onClick={() => setOpen(true)}>RSVP here</button>}
        <OutsideRsvpLink rsvp={rsvp} title={title} label={rsvp.lumaId ? "Open in Luma" : undefined} className={cn("twc-btn", rsvp.lumaId && "twc-btn--outline")} />
      </div>
      {rsvp.lumaId && !open && <p className="text-sm">“RSVP here” loads Luma’s form on this page.</p>}
    </div>
  );
}

function GuestRsvp({ event, business, memberHint = false }: { event: CalEvent; business?: string; memberHint?: boolean }) {
  const [saved, setSaved] = React.useState<LastRsvp | undefined>(undefined);
  const [waiting, setWaiting] = React.useState<string | undefined>(undefined);
  // `at`: the page's own key when the link was given with her answer. Until the page's copy of the event changes, the
  // link just given is right even if that copy was already behind; once it changes, only a matching key keeps it.
  const [join, setJoin] = React.useState<(JoinLink & { at?: string | null }) | undefined>(undefined);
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
  React.useEffect(() => {
    // The one in hand stays while it is still right (also where storage is blocked and nothing could be kept).
    setJoin((now) => (now && (now.key === event.joinKey || ("at" in now && now.at === (event.joinKey ?? null))) ? now : storedLink({ uid: event.uid, joinKey: event.joinKey })));
  }, [event.uid, event.joinKey]);
  const [resets, setResets] = React.useState(0);
  // Forgotten in another tab: this one lets go of what it shows too, and of any answer still on its way.
  React.useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && (e.newValue !== null || eventOf(e.key) !== event.uid)) return;
      if (lastRsvp(event.uid) || waitlistedHere(event.uid)) return;
      noteForgotten(event.uid);
      setSaved(undefined);
      setWaiting(undefined);
      setJoin(undefined);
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
    setJoin(undefined);
    setEditing(false);
    setAnnounce("This device no longer keeps your RSVP.");
    setForgot((n) => n + 1);
  };
  // The button goes with what it forgot: focus moves to the empty form's name field.
  const fresh = React.useRef<HTMLDivElement>(null);
  const [forgot, setForgot] = React.useState(0);
  React.useEffect(() => { if (forgot) fresh.current?.querySelector<HTMLElement>("input:not([type='radio'])")?.focus(); }, [forgot]);
  const link = join && (join.key === event.joinKey || ("at" in join && join.at === (event.joinKey ?? null))) ? join.link : undefined;
  const full = isFull(event);
  return (
    <>
      {waiting && !editing && saved?.status !== "GOING" ? (
        <div ref={outcome} tabIndex={-1} className="flex flex-col gap-4 outline-none">
          <p className="font-display text-[32px] font-extrabold leading-none [font-stretch:75%]">{WAITLISTED}</p>
          <p className="text-sm">{waiting}</p>
          <p className="text-sm">{WAITLIST_NEXT}</p>
          {/* Waiting for a seat and down as a maybe: she was given the link with that answer. */}
          {saved?.status === "MAYBE" && link && <WhereToJoin link={link} />}
          <button type="button" className="twc-btn twc-btn--outline twc-btn--sm w-fit" onClick={() => { setEditing(true); setAnnounce(""); }}>Change my RSVP</button>
        </div>
      ) : saved && !editing ? (
        <div ref={outcome} tabIndex={-1} className="outline-none">
          <RsvpConfirmation event={event} rsvp={saved} link={link} onChange={() => { setEditing(true); setAnnounce(""); }} />
        </div>
      ) : (
        <div ref={fresh} className="contents">
          {memberHint && <p className="text-sm">Member? <Link to="/auth" search={{ next: `/events/${event.slug}` }} className="twc-link">Log in</Link> to answer in one tap.</p>}
          {full && !saved && <p className="text-sm">This event is full. Join the waitlist, or say maybe.</p>}
          <RsvpForm
            key={`${saved ? `${saved.email}-${saved.status}` : "new"}-${resets}`} event={event} initial={saved} business={business}
            onSaved={(rsvp, message, given) => { setSaved(rsvp); setJoin(given && { ...given, at: event.joinKey ?? null }); setEditing(false); setAnnounce(message); setSent((n) => n + 1); }}
            onWaitlisted={(email) => { setWaiting(email); setEditing(false); setAnnounce(WAITLISTED); setSent((n) => n + 1); }}
          />
        </div>
      )}
      {(saved || waiting) && (
        <button type="button" className="twc-link w-fit text-sm" onClick={forget}>Not you? Forget this device</button>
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
  // A failed refetch keeps the answer already shown; only a first read that fails asks to try again.
  if (!mine.data && !mine.isError) return <p role="status" className="text-sm">Loading your RSVP…</p>;
  if (!mine.data) {
    return (
      <div className="twc-notice twc-notice--danger flex flex-col items-start gap-3">
        <p>We couldn’t load your RSVP.</p>
        <button type="button" className="twc-btn twc-btn--outline twc-btn--sm" onClick={() => void mine.refetch()}>Try again</button>
      </div>
    );
  }
  const { status, plusOnes, waitlisted } = mine.data;
  const busy = answer.isPending || wait.isPending;
  const full = isFull(event) && status !== "GOING";
  return (
    <div className="flex flex-col gap-4">
      <p className="font-display text-[32px] font-extrabold leading-none [font-stretch:75%]">
        {status && status !== "NOT_GOING" ? CONFIRMED[status] : waitlisted ? WAITLISTED : status ? CONFIRMED[status] : full ? "This event is full." : "Tap your answer."}
      </p>
      {status === "GOING" && plusOnes > 0 && <p className="text-sm">Bringing {plusOnes}</p>}
      {waitlisted && status !== "GOING" && <p className="text-sm">{WAITLIST_NEXT}</p>}
      <div role="group" aria-label="Your answer" className="flex flex-wrap gap-2">
        {RSVP_STATUSES.map((s) => (
          <button
            key={s} type="button" aria-pressed={status === s} disabled={busy || (s === "GOING" && full)}
            className={cn("twc-btn twc-btn--sm", status !== s && "twc-btn--outline")} onClick={() => answer.mutate(s)}
          >
            {STATUS_LABEL[s]}
          </button>
        ))}
      </div>
      {full && (waitlisted ? (
        <button type="button" className="twc-btn twc-btn--outline twc-btn--sm w-fit" disabled={busy} onClick={() => wait.mutate(false)}>Leave the waitlist</button>
      ) : (
        <button type="button" className="twc-btn twc-btn--sm w-fit" disabled={busy} onClick={() => wait.mutate(true)}>Join the waitlist</button>
      ))}
      {(status === "GOING" || status === "MAYBE") && <AddToCalendar entry={calendarEntry(event)} />}
      {problem && <p role="alert" className="twc-notice twc-notice--danger">{problem}</p>}
      <p role="status" aria-live="polite" className="sr-only">{busy ? "Saving your answer" : announce}</p>
    </div>
  );
}
