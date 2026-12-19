// How far through a long form she is: a bar in as many parts as it has sections. Look and motion: steps.css.
import { cn } from "@/index";

/** Goes to a part: its address, and the move itself (focus included). */
export type StepLink = { href: (step: number) => string; onGo: (step: number) => void };

/** `step` counts from 1. With `go`, from 1101px each part wears its name, a link to it. Drawn for the eye; a screen reader hears the sections' names and which one is current. */
export function Steps({ label, names, step, go, className }: { label: string; names: readonly string[]; step: number; go?: StepLink; className?: string }) {
  return (
    <ol aria-label={label} className={cn("ui-steps", go && "ui-steps--named", className)}>
      {names.map((name, i) => (
        <li key={name} aria-current={i + 1 === step ? "step" : undefined} data-past={i < step || undefined}>
          <span className="sr-only">{i + 1}. {name}</span>
          {go && <a href={go.href(i + 1)} aria-label={`Go to ${name}`} onClick={(event) => { event.preventDefault(); go.onGo(i + 1); }}>{name}</a>}
        </li>
      ))}
    </ol>
  );
}
