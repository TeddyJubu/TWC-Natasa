// DateBlock: a date as a square beside what happens on it. Look: date-block.css.
import { cn } from "@/index";

/** Decorative: the words beside it say the date. `lime` is settled (she's going, it's confirmed), `grey` is over. */
export function DateBlock({ when, tone, className }: { when: { month: string; day: string; weekday: string }; tone?: "lime" | "grey"; className?: string }) {
  return (
    <div aria-hidden className={cn("ui-date", tone && `ui-date--${tone}`, className)}>
      <small>{when.month}</small><b>{when.day}</b><small>{when.weekday}</small>
    </div>
  );
}
