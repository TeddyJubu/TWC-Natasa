// The members' Zoom calendar (/zoom): a cell for each month ahead saying whether its Zoom has a host, waits on the club
// or is open, with the way to ask for it. Her own request shows in its month, where she can withdraw it; anyone else's
// shows only as "Waiting". The form opens in a dialog and keeps what she typed for a month if she closes it, and leaving
// the page with it unsent asks first.
import * as React from "react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@ui-sdk/react/dialog";
import { cn } from "@/index";
import { fieldClass, primaryButton, ring, secondaryButton } from "@/app/layout/app-classes";
import { Chip } from "@/app/layout/app-ui";
import { askConfirm } from "@/app/layout/confirm";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { errorMessage } from "@/features/account/helpers";
import { useDayField } from "./day-field";
import { useAskToHost, useWithdrawZoom } from "./queries";
import { NOTE_MAX, TOPIC_MAX, dayName, monthName, monthSpan, type MyStandingZoom, type MyZoom, type ZoomMonth } from "./zoom";

type Draft = { topic: string; date: string; time: string; note: string };
const EMPTY: Draft = { topic: "", date: "", time: "", note: "" };
const typed = (d: Draft | undefined) => !!d && Object.values(d).some((v) => v.trim() !== "");
/** She can ask for the month: it is ahead, and she has no request standing in it. */
const askable = (m: ZoomMonth) => m.open && (!m.mine || m.mine.status === "declined");
const headingId = (month: string) => `zoom-${month}`;

export function ZoomCalendar({ months }: { months: ZoomMonth[] }) {
  const [asking, setAsking] = React.useState<string | null>(null);
  const [drafts, setDrafts] = React.useState<Record<string, Draft>>({});
  const [said, setSaid] = React.useState("");
  useUnsavedGuard(months.some((m) => askable(m) && typed(drafts[m.month])), "your Zoom request");
  // Asking and withdrawing both take away the button she pressed: focus goes to the month it was for.
  const land = useFocusLanding();
  const done = (month: string, words: string) => {
    setSaid(words);
    land(() => document.getElementById(headingId(month)));
  };
  return (
    <>
      <p role="status" className="sr-only">{said}</p>
      <h2 className="sr-only">The months ahead</h2>
      <ol className="grid grid-cols-1 pt-px pl-px sm:grid-cols-2 lg:grid-cols-3">
        {months.map((m) => <MonthCell key={m.month} m={m} onAsk={() => setAsking(m.month)} onWithdrawn={() => done(m.month, `Your request for ${monthName(m.month)} is withdrawn.`)} />)}
      </ol>
      {asking && (
        <AskDialog
          month={asking} draft={drafts[asking] ?? EMPTY} onDraft={(d) => setDrafts((all) => ({ ...all, [asking]: d }))}
          onClose={() => setAsking(null)}
          onSent={() => {
            setDrafts(({ [asking]: _sent, ...rest }) => rest);
            setAsking(null);
            done(asking, `Sent. Your request for ${monthName(asking)} is waiting on the club.`);
          }}
        />
      )}
    </>
  );
}

function MonthCell({ m, onAsk, onWithdrawn }: { m: ZoomMonth; onAsk: () => void; onWithdrawn: () => void }) {
  const name = monthName(m.month);
  const [month, year] = name.split(" ");
  const confirmed = m.hosts.length > 0;
  const ask = askable(m);
  // A month with nothing in it yet is one row on a phone: its name and state, then the button; the chip says it all.
  const bare = !confirmed && !m.waiting && !m.mine;
  return (
    <li className={cn("-mt-px -ml-px flex min-w-0 flex-col gap-4 border border-ink p-5 max-sm:gap-3 max-sm:px-3.5 max-sm:py-4", confirmed ? "twc-c-lime" : "bg-air-paper", bare && "max-sm:flex-row max-sm:items-center max-sm:justify-between max-sm:py-3")}>
      <div className={cn("flex flex-wrap items-start justify-between gap-2", bare && "max-sm:flex-col max-sm:flex-nowrap max-sm:gap-1.5")}>
        <h3 id={headingId(m.month)} tabIndex={-1} className={cn("font-serif text-[28px]/none text-ink max-sm:text-2xl/none", ring)}>
          {month} <span className="font-sans text-[13px] text-app-muted tabular-nums">{year}</span>
        </h3>
        <span className="flex flex-wrap gap-1.5">
          {confirmed && <Chip tone="ok">Confirmed</Chip>}
          {m.waiting && <Chip tone="pending">{confirmed ? "Another waiting" : "Waiting on the club"}</Chip>}
          {!confirmed && !m.waiting && <Chip>Open</Chip>}
        </span>
      </div>
      {m.hosts.map((h) => (
        <div key={h.id} className="min-w-0 text-[15px]/[1.45] max-sm:text-pretty wrap-anywhere text-ink">
          <p className="font-display text-xl/[1.2]">{h.topic}</p>
          <p className="mt-1">Hosted by <b className="font-semibold">{h.name}</b>{h.mine && " (you)"}</p>
          <p className="text-[13px] text-app-muted">{dayName(h.date, h.time) ?? "Day to be set"}</p>
        </div>
      ))}
      {m.mine && <Mine mine={m.mine} month={name} onWithdrawn={onWithdrawn} />}
      {!confirmed && !m.mine && <p className={cn("text-[13px]/[1.5] max-sm:text-pretty text-app-muted", bare && "max-sm:hidden")}>{m.waiting ? "Someone has asked to host. You can ask too: the club chooses." : "No host yet."}</p>}
      {ask && (
        <button type="button" onClick={onAsk} aria-haspopup="dialog" className={cn(confirmed || m.waiting ? secondaryButton : primaryButton, "mt-auto self-start", bare && "max-sm:my-0 max-sm:shrink-0 max-sm:self-center")}>
          {confirmed ? "Ask to host another" : m.mine ? "Ask again" : "Ask to host"}<span className="sr-only"> in {name}</span>
        </button>
      )}
    </li>
  );
}

/** Her own request for the month, or the club's no to it. A confirmed one is already named above, so only its way out shows. */
function Mine({ mine, month, onWithdrawn }: { mine: MyZoom; month: string; onWithdrawn: () => void }) {
  const withdraw = useWithdrawZoom();
  if (mine.status === "declined") return <p className="text-[13px]/[1.5] text-app-muted">The club couldn’t take your request for “{mine.topic}” this time.</p>;
  const confirmed = mine.status === "confirmed";
  const question = confirmed
    ? `Step down from hosting in ${month}? Your Zoom leaves the calendar and we tell the club.`
    : `Withdraw your request for ${month}? You can ask again while the month is open.`;
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      {!confirmed && (
        <div className="min-w-0 text-[15px]/[1.45] max-sm:text-pretty wrap-anywhere text-ink">
          <p><b className="font-semibold">You asked to host:</b> {mine.topic}</p>
          <p className="text-[13px] text-app-muted">{dayName(mine.date, mine.time) ?? "No day in mind"}. We’ll email you the club’s answer.</p>
        </div>
      )}
      <button
        type="button" className={cn("air-link max-sm:-mb-2", ring)} disabled={withdraw.isPending}
        onClick={() => void askConfirm(question, confirmed ? "Step down" : "Withdraw", true).then((yes) => { if (yes) withdraw.mutate({ id: mine.id }, { onSuccess: onWithdrawn }); })}
      >
        {confirmed ? "I can’t host after all" : "Withdraw my request"}<span className="sr-only"> for {month}</span>
      </button>
      {withdraw.isError && <p role="alert" className="text-sm text-danger">{errorMessage(withdraw.error)}</p>}
    </div>
  );
}

/**
 * Her own standing requests off the calendar, for a plan that no longer has it: she may still be down as a host, so she
 * can still step down. Nothing of anyone else's, and nothing at all when she has none.
 */
export function MyZooms({ zooms }: { zooms: MyStandingZoom[] }) {
  const [said, setSaid] = React.useState("");
  const land = useFocusLanding();
  const heading = React.useRef<HTMLHeadingElement>(null);
  if (zooms.length === 0 && !said) return null;
  return (
    <section className="mt-8 grid max-w-3xl gap-4" aria-labelledby="zoom-mine">
      <h2 ref={heading} id="zoom-mine" tabIndex={-1} className={cn("font-serif text-[28px]/none text-ink", ring)}>Your Zooms</h2>
      <p role="status" className="text-[15px]/[1.5] text-ink empty:hidden">{said}</p>
      {zooms.length > 0 && (
        <>
          <p className="text-[15px]/[1.5] max-sm:text-pretty text-app-muted">{zooms.length === 1 ? "This one still stands. If you can’t host it" : "These still stand. If you can’t host one"}, tell the club here.</p>
          <ul className="grid gap-4">
            {zooms.map((z) => (
              <li key={z.id} className={cn("flex min-w-0 flex-col items-start gap-3 border border-ink p-5", z.status === "confirmed" ? "twc-c-lime" : "bg-air-paper")}>
                <div className="flex w-full flex-wrap items-start justify-between gap-x-3 gap-y-2">
                  <h3 className="font-serif text-2xl/none text-ink">{monthName(z.month)}</h3>
                  {z.status === "confirmed" ? <Chip tone="ok">Confirmed</Chip> : <Chip tone="pending">Waiting on the club</Chip>}
                </div>
                {z.status === "confirmed" && (
                  <div className="min-w-0 text-[15px]/[1.45] max-sm:text-pretty wrap-anywhere text-ink">
                    <p><b className="font-semibold">You’re hosting:</b> {z.topic}</p>
                    <p className="text-[13px] text-app-muted">{dayName(z.date, z.time) ?? "Day to be set"}</p>
                  </div>
                )}
                <Mine
                  mine={z} month={monthName(z.month)}
                  onWithdrawn={() => { setSaid(`Your request for ${monthName(z.month)} is withdrawn.`); land(() => heading.current); }}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function AskDialog({ month, draft, onDraft, onClose, onSent }: {
  month: string; draft: Draft; onDraft: (d: Draft) => void; onClose: () => void; onSent: () => void;
}) {
  const ask = useAskToHost();
  const id = React.useId();
  const name = monthName(month);
  const set = (patch: Partial<Draft>) => { if (ask.isError) ask.reset(); onDraft({ ...draft, ...patch }); };
  const dayField = useDayField(draft.date, () => set({ date: "", time: "" }));
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="fixed inset-0 m-auto h-fit max-h-[calc(100dvh-32px)] w-[min(560px,calc(100vw-32px))] overflow-y-auto bg-air-paper p-6 text-left text-ink shadow-air-menu backdrop:bg-black/50">
        <DialogTitle className="font-serif text-3xl">Host a Zoom in {name}</DialogTitle>
        <form className="mt-3 grid gap-4" onSubmit={(e) => { e.preventDefault(); if (!ask.isPending) ask.mutate({ month, ...draft }, { onSuccess: onSent }); }}>
          <DialogDescription className="text-[15px]/[1.5] text-app-muted">
            The club reads your request and emails you either way. If it’s a yes, members see your name and your topic here.
          </DialogDescription>
          <div className="grid gap-1.5">
            <label htmlFor={`${id}-topic`} className="air-lbl">What’s it about?</label>
            <input id={`${id}-topic`} value={draft.topic} maxLength={TOPIC_MAX} required className={fieldClass} onChange={(e) => set({ topic: e.currentTarget.value })} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid min-w-0 gap-1.5">
              <label htmlFor={`${id}-date`} className="air-lbl">A day you’d like (optional)</label>
              <input id={`${id}-date`} type="date" value={draft.date} {...monthSpan(month)} required={draft.time !== ""} className={fieldClass} {...dayField} onChange={(e) => set({ date: e.currentTarget.value })} />
            </div>
            <div className="grid min-w-0 gap-1.5">
              <label htmlFor={`${id}-time`} className="air-lbl">New York time (optional)</label>
              <input id={`${id}-time`} type="time" value={draft.time} className={fieldClass} onChange={(e) => set({ time: e.currentTarget.value })} />
            </div>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor={`${id}-note`} className="air-lbl">A note to the club (optional)</label>
            <textarea id={`${id}-note`} value={draft.note} maxLength={NOTE_MAX} rows={3} aria-describedby={`${id}-hint`} className={fieldClass} onChange={(e) => set({ note: e.currentTarget.value })} />
            <p id={`${id}-hint`} className="text-xs text-app-muted">Only the club reads this. {[...draft.note].length} of {NOTE_MAX} characters.</p>
          </div>
          {ask.isError && <p role="alert" className="text-sm text-danger">{errorMessage(ask.error)}</p>}
          <div className="flex flex-wrap justify-end gap-2.5">
            <DialogClose className={secondaryButton}>Cancel</DialogClose>
            <button type="submit" className={primaryButton} disabled={ask.isPending}>{ask.isPending ? "Sending…" : "Send my request"}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
