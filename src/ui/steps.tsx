// How far through a long form she is: a bar in as many parts as it has sections. Look and motion: steps.css.
import { cn } from "@/index";

/** `step` counts from 1. Drawn for the eye; a screen reader hears the sections' names and which one is current. */
export function Steps({ label, names, step, className }: { label: string; names: readonly string[]; step: number; className?: string }) {
  return (
    <ol aria-label={label} className={cn("ui-steps", className)}>
      {names.map((name, i) => (
        <li key={name} aria-current={i + 1 === step ? "step" : undefined} data-past={i < step || undefined}><span className="sr-only">{i + 1}. {name}</span></li>
      ))}
    </ol>
  );
}
