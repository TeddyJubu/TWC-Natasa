import * as React from "react";
import { NeedsScript } from "@/app/layout/NeedsScript";
import { createFileRoute } from "@tanstack/react-router";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { Refusal } from "@/app/refusal";
import { previewOn } from "@/app/site-preview";
import { EventDateTime } from "@/features/cal/events-ui";
import { changeGuestRsvp, keepChangedRsvp, readGuestRsvp } from "@/features/cal/queries";
import { calendarEntry } from "@/features/cal/event-state";
import { OutsideRsvpPanel, RsvpStatusSelector, WhereToJoin } from "@/features/cal/rsvp";
import { MAX_PLUS_ONES, ticketsSoon, type GuestRsvpView, type RsvpStatus } from "@/features/cal/types";
import { AddToCalendar } from "@/features/cal/ui";
import { Button, Field, Input, Loading, Notice, TextLink } from "@/ui";

// A guest's own link to her RSVP (task E-15b; owner's answer to question 10), emailed with each answer she gives, its
// token in the fragment so it reaches no log. It shows her answer and, while she is coming, how to join; a change uses
// the link, and the confirmation of the change brings a new one.
export const Route = createFileRoute("/rsvp")({
  head: () => ({
    meta: [
      { title: "Your RSVP — The Women’s Collective" },
      { name: "description", content: "See or change your RSVP to a Women’s Collective event." },
      // A one-off page reached from an emailed link, never for search engines.
      { name: "robots", content: "noindex" },
    ],
  }),
  component: GuestRsvpPage,
});

const ANSWER: Record<RsvpStatus, string> = { GOING: "You’re going.", MAYBE: "You’re down as a maybe.", NOT_GOING: "You can’t go." };
const guestsOf = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;
/** Her answer in words, with who she brings. */
const answered = (status: RsvpStatus, plusOnes: number) => (status === "GOING" && plusOnes ? `You’re going, with ${guestsOf(plusOnes)}.` : ANSWER[status]);
type State =
  | { at: "checking" } | { at: "gone"; message: string } | { at: "open"; view: GuestRsvpView }
  | { at: "changed"; view: GuestRsvpView; status: RsvpStatus; plusOnes: number; emailed: boolean };

function GuestRsvpPage() {
  const [token, setToken] = React.useState("");
  const [state, setState] = React.useState<State>({ at: "checking" });
  const [status, setStatus] = React.useState<RsvpStatus>("GOING");
  const [guests, setGuests] = React.useState("0");
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);

  // Another emailed link opened in this tab changes only the fragment: the page reads that one instead, and a read
  // still on its way for the one before is ignored.
  React.useEffect(() => {
    let current = 0;
    const open = async () => {
      const asked = ++current;
      const found = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
      setToken(found);
      setProblem(null);
      if (!found) return setState({ at: "gone", message: "This link isn’t complete. Open the newest link from your email." });
      setState({ at: "checking" });
      try {
        const view = await readGuestRsvp(found);
        if (asked !== current) return;
        setState({ at: "open", view });
        // The host may have given her a seat since: this device stops saying she waits.
        if (view.rsvp) keepChangedRsvp(view.event.uid, view.rsvp.email, view.rsvp.status, view.rsvp.plusOnes);
        if (view.rsvp) setStatus(view.rsvp.status);
        setGuests(String(view.rsvp?.plusOnes ?? 0));
      } catch (error) {
        if (asked !== current) return;
        setState({ at: "gone", message: error instanceof Refusal ? error.message : "Something went wrong. Please try again." });
      }
    };
    const onHash = () => { void open(); };
    onHash();
    window.addEventListener("hashchange", onHash);
    return () => {
      current = -1;
      window.removeEventListener("hashchange", onHash);
    };
  }, []);

  async function change(e: React.FormEvent) {
    e.preventDefault();
    if (busy || state.at !== "open") return;
    const bringing = status === "GOING" && !ticketsSoon(state.view.event.access) ? Number(guests) : undefined;
    if (bringing !== undefined && !(guests.trim() && Number.isInteger(bringing) && bringing >= 0 && bringing <= MAX_PLUS_ONES)) return setProblem(`Bring between 0 and ${MAX_PLUS_ONES} guests.`);
    setBusy(true);
    setProblem(null);
    try {
      const saved = await changeGuestRsvp(token, status, bringing);
      const plusOnes = saved.plusOnes ?? 0;
      if (state.view.rsvp) keepChangedRsvp(state.view.event.uid, state.view.rsvp.email, saved.status, plusOnes);
      setState({ at: "changed", view: { ...state.view, joinDetails: saved.joinDetails ?? null }, status: saved.status, plusOnes, emailed: !!saved.emailed });
    } catch (error) {
      // The link no longer opens anything (an earlier try used it, say): the answer drawn above may not be hers any more.
      if (error instanceof Refusal && error.status === 404) return setState({ at: "gone", message: error.message });
      setProblem(error instanceof Refusal ? error.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  // The form and its button are gone once the change is saved: focus goes to the answer as it is drawn.
  const answer = React.useRef<HTMLParagraphElement>(null);
  React.useEffect(() => { if (state.at === "changed") answer.current?.focus(); }, [state.at]);

  const view = state.at === "open" || state.at === "changed" ? state.view : null;
  const now = state.at === "changed" ? state.status : view?.rsvp?.status;
  const had = view?.rsvp?.plusOnes ?? 0;
  // Seats are sold here now: a link keeps the guests she has and adds none.
  const counted = !ticketsSoon(view?.event.access);
  const coming = (now === "GOING" || now === "MAYBE") && view?.event.status !== "CANCELLED";
  return (
    <AppPage trail={false}>
      <AppNav bare />
      <main id="main" tabIndex={-1} className="twc-sec flex max-w-[640px] flex-col gap-6 outline-none">
        <span className="twc-eyebrow">Your RSVP</span>
        <h1 className="twc-h2">{view ? view.event.title : "Your RSVP"}</h1>
        {state.at === "checking" && <><Loading className="air-wait">Opening your link…</Loading><NeedsScript /></>}
        {state.at === "gone" && <Notice tone="danger">{state.message}</Notice>}
        {view && <EventDateTime event={view.event} />}
        {state.at === "open" && (
          <>
            <p className="font-display text-[28px] font-extrabold leading-none [font-stretch:75%]">
              {state.view.rsvp ? answered(state.view.rsvp.status, had) : "We don’t have an answer from you for this event."}
            </p>
            {state.view.joinDetails && <WhereToJoin link={state.view.joinDetails} />}
            {state.view.event.status === "CANCELLED" ? <p>This event has been cancelled.</p> : state.view.event.rsvp ? (
              <OutsideRsvpPanel title={state.view.event.title} rsvp={state.view.event.rsvp} />
            ) : (
              <form method="post" noValidate className="flex flex-col gap-4" aria-label="Change your RSVP" onSubmit={(e) => void change(e)}>
                <RsvpStatusSelector value={status} onChange={(s) => { setStatus(s); setProblem(null); }} disabled={busy} />
                {status === "GOING" && counted && (
                  <Field label="Guests you’re bringing">
                    <Input type="number" inputMode="numeric" min={0} max={MAX_PLUS_ONES} value={guests} onChange={(e) => { setGuests(e.target.value); setProblem(null); }} />
                  </Field>
                )}
                {status !== "GOING" && had > 0 && <p className="text-sm">The {had === 1 ? "place" : "places"} for your {guestsOf(had)} {had === 1 ? "goes" : "go"} with this change.</p>}
                {problem && <Notice tone="danger">{problem}</Notice>}
                <Button type="submit" className="w-fit" busy={busy} busyLabel="Sending…" disabled={!busy && status === state.view.rsvp?.status && !(status === "GOING" && counted && Number(guests) !== had)}>Change my RSVP</Button>
                <p className="text-sm">This link changes your answer once; we’ll email you a new one with the change.</p>
              </form>
            )}
          </>
        )}
        {state.at === "changed" && (
          <div role="status" className="flex flex-col gap-3">
            <p ref={answer} tabIndex={-1} className="font-display text-[28px] font-extrabold leading-none outline-none [font-stretch:75%]">{answered(state.status, state.plusOnes)}</p>
            <p>{state.emailed ? "We’ve emailed you a confirmation with a new link; this one is used." : "Your answer is saved. This link is used."}</p>
          </div>
        )}
        {view && coming && <AddToCalendar entry={{ ...calendarEntry(view.event, view.joinDetails ?? undefined), ...(view.membersOnly && { url: undefined }) }} />}
        {view && !view.membersOnly && (
          <TextLink look="quiet" to="/events/$slug" reloadDocument={previewOn()} params={{ slug: view.event.slug }} search={view.business ? { business: view.business } : undefined} className="twc-hit w-fit">
            See the event
          </TextLink>
        )}
      </main>
      <AppFooter bare />
    </AppPage>
  );
}
