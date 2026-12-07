// "Find your constellation" (Tiers spec §6, task SYE-52): a zip code search that answers with her constellation and a
// "Join <Constellation>" button that opens the join flow with that constellation chosen, or, for a zip none of the five
// covers yet, says so and offers the letter. The answer comes from zip-constellation.ts, in the page: no request.
import { useId, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { constellationOfZip, type ZipAnswer } from "@/features/directory/zip-constellation";
import type { ConId } from "@/features/directory/constellations";
import { NewsletterSignup } from "@/features/newsletter/NewsletterSignup";
import { JOIN_CLASS } from "@/app/layout/twc";
import { CONSTELLATIONS } from "./constellations";

/** Each constellation's words on the canvas and the join flow's area for it (`AREAS` in applications/schema.ts). */
export const FIND: Record<ConId, { short: (typeof CONSTELLATIONS)[number]["short"]; area: string }> = {
  nb: { short: "NB", area: "north-brooklyn" },
  wq: { short: "WQ", area: "queens" },
  sb: { short: "SB", area: "brownstone-brooklyn" },
  uptown: { short: "UP", area: "uptown-manhattan" },
  downtown: { short: "DT", area: "downtown-manhattan" },
};

const INVALID = "Enter a five-digit zip code, like 11222.";

/** `H`: the section's heading level, h2 on /constellations, h3 inside the home page's constellations section. */
export function FindConstellation({ H = "h2" }: { H?: "h2" | "h3" }) {
  const uid = useId();
  const [answer, setAnswer] = useState<ZipAnswer | null>(null);
  const invalid = answer?.kind === "invalid";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAnswer(constellationOfZip(String(new FormData(event.currentTarget).get("zip") ?? "")));
  }

  return (
    <section className="twc-find" aria-labelledby={`${uid}-title`}>
      <H id={`${uid}-title`} className="twc-h3">Find your <i>constellation</i></H>
      <form className="twc-find__form" role="search" aria-labelledby={`${uid}-title`} onSubmit={submit} noValidate>
        <div className="twc-field">
          <label htmlFor={`${uid}-zip`}>Your zip code</label>
          <input id={`${uid}-zip`} name="zip" className="twc-input" inputMode="numeric" autoComplete="postal-code" maxLength={10}
            aria-invalid={invalid || undefined} aria-describedby={invalid ? `${uid}-answer` : undefined} />
        </div>
        <button type="submit" className="twc-btn">Find</button>
      </form>
      {/* Always mounted, so each answer is announced when it changes; what she can do next sits outside it, so a form is
          never inside a live region. */}
      <div id={`${uid}-answer`} role="status" aria-live="polite" className="twc-find__answer">
        {answer && <Words answer={answer} />}
      </div>
      {answer && <Next answer={answer} />}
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
      <p className="twc-meta">{c.hoods} · {c.status}</p>
    </>
  );
}

function Next({ answer }: { answer: ZipAnswer }) {
  if (answer.kind === "invalid") return null;
  if (answer.kind === "outside") return <NewsletterSignup className="twc-find__letter" />;
  const c = named(answer);
  return <Link to="/join" search={{ area: FIND[answer.con].area }} className={`${JOIN_CLASS} self-start`}>Join {c.name}</Link>;
}
