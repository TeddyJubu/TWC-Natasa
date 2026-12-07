import * as React from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { mainButton, ring, secondaryButton } from "@/app/layout/app-classes";
import { Icon } from "@/app/layout/icons";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { askConfirm } from "@/app/layout/confirm";
import { calEventsQuery } from "@/features/cal/queries";
import { formatRange } from "@/features/cal/time";
import { ownLexiconQuery, useSaveLexicon } from "@/features/lexicon/queries";
import { REQUIRED_PROMPTS, type AnswerValue, type OwnLexicon, type PromptId } from "@/features/lexicon/prompts";
import type { Profile } from "@/features/members/queries";
import { PromptField, Star } from "./LexiconSection";
import { filled } from "./lexicon-draft";
import { errorMessage } from "./helpers";

const storageKey = (userId: string) => `twc-youre-in:v1:${userId}`;

/** The welcome's five ★ steps (Lexicon §4, §10): the cover, then the four required prompts. */
type Step = "cover" | PromptId;
const STEPS: readonly Step[] = ["cover", ...REQUIRED_PROMPTS];
const COVER = ["headshot", "name", "profession", "neighborhood"] as const;
type Cover = Record<(typeof COVER)[number], boolean>;

/**
 * The welcome (Tiers spec §7 step 8) after approval, on /account while her card is still private: the five ★ prompts
 * one at a time (saved through the Lexicon's own save, so the "Your lexicon" card below shows the same answers), her
 * profile star filling as she goes, her next two events from the public calendar (dropped when there are none), and
 * the visibility next steps. Dismiss is per account in localStorage so a shared browser doesn't hide it for someone
 * else. Unnumbered on purpose — it sits above the account sections and must not steal their 01.
 */
export function YoureIn({ userId, profile, avatar }: { userId: string; profile: Profile; avatar?: string }) {
  const key = storageKey(userId);
  const headingId = React.useId();
  const [open, setOpen] = React.useState(() => {
    try {
      return localStorage.getItem(key) !== "1";
    } catch {
      return true;
    }
  });

  const [unsaved, setUnsaved] = React.useState(false);
  if (!open) return null;

  async function dismiss() {
    if (unsaved && !(await askConfirm("Close the welcome? Your answer to this prompt isn’t saved yet.", "Close it"))) return;
    try {
      localStorage.setItem(key, "1");
    } catch {
      /* private mode: still hide for this visit */
    }
    setOpen(false);
  }

  const cover: Cover = { headshot: !!avatar, name: !!profile.full_name.trim(), profession: !!profile.role_title.trim(), neighborhood: !!profile.neighborhood };

  return (
    <section
      id="youre-in"
      aria-labelledby={headingId}
      className="air-card twc-c-lime mt-8 border-t-0 px-5 pt-5 pb-1 sm:px-8 sm:pt-7 [counter-increment:none]"
    >
      <header className="air-ch">
        <div className="min-w-0">
          <h2 id={headingId}>You’re in</h2>
          <p className="air-sub">Welcome to The Women’s Collective. Your card is a private draft until you choose to show it.</p>
        </div>
        <button type="button" onClick={() => void dismiss()} className={cn(secondaryButton, "shrink-0")}>
          Got it
        </button>
      </header>
      <Prompts userId={userId} cover={cover} onDirty={setUnsaved} />
      <NextEvents />
      <h3 className="air-lbl pt-6 pb-2">Then</h3>
      <ol className="air-rows air-rule border-ink text-[14.5px] font-medium text-ink">
        <li className="flex gap-3 px-4 py-4 sm:px-5.5">
          <span className="air-lbl w-8 shrink-0 pt-0.5" aria-hidden>01</span>
          <p>Check the draft we filled from your application — role, business, and anything else you already answered. Edit what needs a polish.</p>
        </li>
        <li className="flex gap-3 px-4 py-4 sm:px-5.5">
          <span className="air-lbl w-8 shrink-0 pt-0.5" aria-hidden>02</span>
          <p>Add a portrait (the round one above). Neighbors see initials until you do.</p>
        </li>
        <li className="flex gap-3 px-4 py-4 sm:px-5.5">
          <span className="air-lbl w-8 shrink-0 pt-0.5" aria-hidden>03</span>
          <p>
            When you’re ready to appear, open{" "}
            <a href="#visibility" className={cn("air-link", ring)}>Visibility</a>
            {" "}and turn on the member directory, so other members can find you.
          </p>
        </li>
      </ol>
      <div className="flex flex-wrap gap-3 pt-2 pb-6">
        <a href="#visibility" className={mainButton}>
          Open visibility <Icon name="eye" />
        </a>
        <Link to="/directory" className={cn(secondaryButton)}>
          Browse the directory <Icon name="arrow-right" />
        </Link>
      </div>
    </section>
  );
}

const done = (step: Step, saved: OwnLexicon, cover: Cover) => (step === "cover" ? COVER.every((k) => cover[k]) : filled(saved.answers[step]));

type DirtyFn = (dirty: boolean) => void;

function Prompts({ userId, cover, onDirty }: { userId: string; cover: Cover; onDirty: DirtyFn }) {
  const state = useQuery(ownLexiconQuery(userId));
  if (!state.data) return null;
  return <Guide userId={userId} saved={state.data} cover={cover} onDirty={onDirty} />;
}

/** One ★ step at a time; Save keeps the answer and moves on to the next one not yet done, Skip just moves on. */
function Guide({ userId, saved, cover, onDirty }: { userId: string; saved: OwnLexicon; cover: Cover; onDirty: DirtyFn }) {
  const firstOpen = () => STEPS.findIndex((s) => !done(s, saved, cover));
  const [at, setAt] = React.useState(() => Math.max(firstOpen(), 0));
  const [value, setValue] = React.useState<AnswerValue | undefined>(undefined);
  const save = useSaveLexicon(userId);
  const step = STEPS[at]!;
  const current = step === "cover" ? undefined : value ?? saved.answers[step];
  const dirty = step !== "cover" && value !== undefined && JSON.stringify(value) !== JSON.stringify(saved.answers[step]);
  useUnsavedGuard(dirty, "your welcome answer");
  React.useEffect(() => onDirty(dirty), [dirty, onDirty]);
  const left = STEPS.filter((s) => !done(s, saved, cover)).length;

  const go = (next: number) => { save.reset(); setValue(undefined); setAt(next % STEPS.length); };
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (step === "cover") return go(at + 1);
    if (!dirty) return go(at + 1);
    if (!filled(current)) return;
    save.mutate({ answers: { [step]: current } }, {
      onSuccess: (next) => {
        const after = [...STEPS.slice(at + 1), ...STEPS.slice(0, at)].find((s) => !done(s, next, cover));
        go(after ? STEPS.indexOf(after) : at + 1);
      },
    });
  }

  if (left === 0) {
    return (
      <div className="grid gap-6 border-t border-ink/15 pt-5 pb-6 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
        <p className="text-[14.5px] font-medium">
          ★ All five prompts are done. Change them, or add more, under{" "}
          <a href="#lexicon" className={cn("air-link", ring)}>Your lexicon</a>.
        </p>
        <Star star={saved.star} />
      </div>
    );
  }

  return (
    <div className="grid gap-6 border-t border-ink/15 pt-5 pb-6 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
      <form noValidate onSubmit={submit} className="grid content-start gap-4" aria-label="Your five ★ prompts">
        <p className="air-lbl">
          ★ Your five prompts, under five minutes · {left === 0 ? "all done" : `${STEPS.length - left} of ${STEPS.length} done`}
        </p>
        <p className="text-sm" aria-live="polite">Prompt {at + 1} of {STEPS.length}</p>
        <fieldset disabled={save.isPending} className="grid gap-4">
          {step === "cover" ? <CoverStep cover={cover} /> : (
            <PromptField key={step} id={step} value={current} onChange={setValue} idPrefix="welcome" />
          )}
        </fieldset>
        {save.isError && <p role="alert" className="text-sm">{errorMessage(save.error)}</p>}
        <div className="flex flex-wrap gap-3">
          {step !== "cover" && (
            <button type="submit" className={mainButton} disabled={save.isPending || !filled(current)}>
              {save.isPending ? "Saving…" : "Save and continue"}
            </button>
          )}
          <button type={step === "cover" ? "submit" : "button"} className={secondaryButton} disabled={save.isPending} onClick={step === "cover" ? undefined : () => go(at + 1)}>
            {step === "cover" ? "Next" : "Skip for now"}
          </button>
        </div>
      </form>
      <Star star={saved.star} />
    </div>
  );
}

function CoverStep({ cover }: { cover: Cover }) {
  return (
    <div className="grid gap-2">
      <p className="air-lbl">★ Cover: headshot, name, profession and neighborhood</p>
      <ul className="grid gap-1 text-sm">
        {COVER.map((k) => (
          <li key={k} className={cover[k] ? undefined : "text-app-muted"}>
            <span aria-hidden="true">{cover[k] ? "✓" : "○"} </span>{k[0]!.toUpperCase() + k.slice(1)}<span className="sr-only">{cover[k] ? ": done" : ": not yet"}</span>
          </li>
        ))}
      </ul>
      <p className="text-sm">
        Your portrait is the round one at the top of this page; your name and profession are on your{" "}
        <a href="#directory-card" className={cn("air-link", ring)}>Directory card</a>, your neighborhood under{" "}
        <a href="#where" className={cn("air-link", ring)}>Where you belong</a>.
      </p>
    </div>
  );
}

/** Upcoming events read, so two remain after cancelled ones (which the list keeps, marked) are left out. */
const NEXT_READ = 6;

/** Her next two events from the public calendar; with none (or the calendar not answering) the line is dropped. */
function NextEvents() {
  const { data } = useQuery(calEventsQuery({ tab: "upcoming", take: NEXT_READ }));
  const events = (data?.events ?? []).filter((e) => e.status !== "CANCELLED").slice(0, 2);
  if (!events.length) return null;
  return (
    <div className="grid gap-2 border-t border-ink/15 pt-5 pb-6">
      <h3 className="air-lbl">Your next two events</h3>
      <ul className="grid gap-2 text-[14.5px]">
        {events.map((e) => (
          <li key={e.uid}>
            <Link to="/events/$slug" params={{ slug: e.slug }} className={cn("air-link font-semibold", ring)}>{e.title}</Link>
            <span className="block text-sm text-app-muted">{formatRange(e.startTime, e.endTime, e.timeZone, "en-US")}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
