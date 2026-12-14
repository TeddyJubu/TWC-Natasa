// A number that says it changed: the new one rises in when it grew, drops in when it fell (count.css). Nothing moves the
// first time it is drawn. The box is as wide as its digits, so a label beside it never jumps for a change of one.
import * as React from "react";
import { cn } from "@/index";

export function Count({ value, className }: { value: number; className?: string }) {
  const [seen, setSeen] = React.useState<{ value: number; dir?: "up" | "down" }>({ value });
  if (seen.value !== value) setSeen({ value, dir: value > seen.value ? "up" : "down" });
  return <span className={cn("ui-count", className)}><span key={value} data-dir={seen.dir}>{value}</span></span>;
}

/** How much waits on someone, on butter: it pops in, and its number turns. Decorative to a screen reader, which hears `label` after the row's own. */
export function CountBadge({ value, label }: { value: number; label: string }) {
  if (value <= 0) return null;
  return <><span aria-hidden className="ui-badge-n"><Count value={value} /></span><span className="sr-only">, {value} {label}</span></>;
}
