// "Find your constellation" (Tiers spec §6, task SYE-52): a zip code search that answers with her constellation and a
// "Join <Constellation>" button that opens the join flow with that constellation chosen, or, for a zip none of the five
// covers yet, says so and offers the letter. The answer comes from zip-constellation.ts, in the page: no request.
import { useId, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { constellationOfZip, type ZipAnswer } from "@/features/directory/zip-constellation";
import type { ConId } from "@/features/directory/constellations";
import { FIND } from "./find-areas";
import { NewsletterSignup } from "@/features/newsletter/NewsletterSignup";
import { JOIN_CLASS } from "@/app/layout/twc";
import { CONSTELLATIONS } from "./constellations";
import type { PlanId } from "@/features/membership/plans";

const INVALID = "Enter a five-digit zip code, like 11222.";

/** `H`: the section's heading level, h2 on /constellations, h3 inside the home page's constellations section and on
 * /join's area step, where `plan` is the plan she already chose, kept on the join link. */
export function FindConstellation({ H = "h2", plan, className = "" }: { H?: "h2" | "h3"; plan?: PlanId; className?: string }) {
  const uid = useId();
  const [answer, setAnswer] = useState<ZipAnswer | null>(null);
  const invalid = answer?.kind === "invalid";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAnswer(constellationOfZip(String(new FormData(event.currentTarget).get("zip") ?? "")));
  }

  return (
    <section className={`twc-find ${className}`.trim()} aria-labelledby={`${uid}-title`}>
      <H id={`${uid}-title`} className="twc-h3">Find your <i>constellation</i></H>
      <form method="post" className="twc-find__form" role="search" aria-labelledby={`${uid}-title`} onSubmit={submit} noValidate>
        <div className="twc-field">
          <label htmlFor={`${uid}-zip`}>Your zip code</label>
          <input id={`${uid}-zip`} name="zip" className="twc-input" inputMode="numeric" autoComplete="postal-code"
            aria-invalid={invalid || undefined} aria-describedby={invalid ? `${uid}-answer` : undefined} />
        </div>
        <button type="submit" className="twc-btn">Find</button>
      </form>
      {/* Always mounted, so each answer is announced when it changes; what she can do next sits outside it, so a form is
          never inside a live region. */}
      <div id={`${uid}-answer`} role="status" aria-live="polite" className="twc-find__answer">
        {answer && <Words answer={answer} />}
      </div>
      {answer && <Next answer={answer} plan={plan} />}
    </section>
  );
}

const named = (answer: Extract<ZipAnswer, { con: ConId }>) => CONSTELLATIONS.find((x) => x.short === FIND[answer.con].short)!;

function Words({ answer }: { answer: ZipAnswer }) {
  if (answer.kind === "invalid") return <p className="twc-error">{INVALID}</p>;
  if (answer.kind === "outside") {
    return <p><b>{answer.zip}</b> isn’t in one of our five constellations yet. Get the letter and hear first when the Collective reaches you.</p>;
  }
  const c = named(answer);
  return (
    <>
      {answer.kind === "in"
        ? <p><b>{answer.zip}</b> is in <strong>{c.name}</strong>.</p>
        : <p>Part of <b>{answer.zip}</b> is in <strong>{c.name}</strong>. If you live in one of its neighborhoods, it’s your constellation.</p>}
      <p className="twc-meta">{c.hoods}&nbsp;· <span className="whitespace-nowrap">{c.status}</span></p>
    </>
  );
}

function Next({ answer, plan }: { answer: ZipAnswer; plan?: PlanId }) {
  if (answer.kind === "invalid") return null;
  if (answer.kind === "outside") return <NewsletterSignup className="twc-find__letter" />;
  const c = named(answer);
  return <Link to="/join" search={{ area: FIND[answer.con].area, ...(plan && { plan }) }} className={`${JOIN_CLASS} self-start`}>Join {c.name}</Link>;
}
