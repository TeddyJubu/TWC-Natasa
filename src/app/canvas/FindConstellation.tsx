// "Find your constellation" (Tiers spec §6, task SYE-52): a zip code search that answers with her constellation and a
// "Join <Constellation>" button that opens the join flow with that constellation chosen, or, for a zip none of the five
// covers yet, says so and offers the letter. The answer comes from zip-constellation.ts, in the page: no request.
import { useId, useState, type FormEvent } from "react";
import { constellationOfZip, type ZipAnswer } from "@/features/directory/zip-constellation";
import type { ConId } from "@/features/directory/constellations";
import { FIND } from "./find-areas";
import { NewsletterSignup, type NewsletterSignupProps } from "@/features/newsletter/NewsletterSignup";
import { JoinButton } from "@/app/layout/twc";
import { Button, Field, Input } from "@/ui";
import { CONSTELLATIONS } from "./constellations";
import type { PlanId } from "@/features/membership/plans";

const INVALID = "Enter a five-digit zip code, like 11222.";

/** `H`: the section's heading level, h2 on /constellations, h3 inside the home page's constellations section and on
 * /join's area step, where `plan` is the plan she already chose, kept on the join link. */
export function FindConstellation({ H = "h2", plan, className = "", sendLetter }: { H?: "h2" | "h3"; plan?: PlanId; className?: string; /** The letter sign-up's sender for an out-of-area zip; the workbench passes a fake. */ sendLetter?: NewsletterSignupProps["send"] }) {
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
        <Field id={`${uid}-zip`} label="Your zip code">
          <Input name="zip" inputMode="numeric" autoComplete="postal-code" aria-invalid={invalid || undefined} aria-describedby={invalid ? `${uid}-answer` : undefined} />
        </Field>
        <Button type="submit">Find</Button>
      </form>
      {/* Always mounted, so each answer is announced when it changes; what she can do next sits outside it, so a form is
          never inside a live region. */}
      <div id={`${uid}-answer`} role="status" aria-live="polite" className="twc-find__answer">
        {answer && <Words answer={answer} />}
      </div>
      {answer && <Next answer={answer} plan={plan} sendLetter={sendLetter} />}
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
      <p className="twc-meta">{c.also ? `${c.hoods} — ${c.also}` : c.hoods}&nbsp;· <span className="whitespace-nowrap">{c.status}</span></p>
    </>
  );
}

function Next({ answer, plan, sendLetter }: { answer: ZipAnswer; plan?: PlanId; sendLetter?: NewsletterSignupProps["send"] }) {
  if (answer.kind === "invalid") return null;
  if (answer.kind === "outside") return <NewsletterSignup className="twc-find__letter" send={sendLetter} />;
  const c = named(answer);
  return <JoinButton area={FIND[answer.con].area} plan={plan} arrow={false} className="self-start">Join {c.name}</JoinButton>;
}
