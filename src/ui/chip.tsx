// Chip, Flag and Count: the small marks beside a name. Look and motion: chip.css.
import * as React from "react";
import { cn } from "@/index";
import { Changing } from "./change";

/**
 * What a chip's colour says, the same everywhere: `pending` waits on someone (butter), `ok` is settled (ink), `no` is a
 * refusal (wine), `open` takes answers now (lime), `always` never closes (mint). The rest is a plain fact: `muted` on
 * white, `outline` on whatever it sits on.
 */
export type ChipTone = "pending" | "ok" | "no" | "open" | "always" | "muted" | "outline";
const TONE: Record<ChipTone, string> = {
  pending: "twc-chip--pending", ok: "twc-chip--ok", no: "twc-chip--no", open: "twc-chip--open", always: "twc-chip--always", muted: "", outline: "twc-chip--ring",
};

/** `status` is the tracked capitals of a row's state; `tag` is a sentence-case fact ("Coffee", "60 min", "Cancelled"). */
export function Chip({ tone = "muted", look = "status", className, children, ...rest }: { tone?: ChipTone; look?: "status" | "tag" } & React.ComponentProps<"span">) {
  return <span {...rest} className={cn("twc-chip", look === "status" && "twc-chip--caps", TONE[tone], className)}><Changing>{children}</Changing></span>;
}

/** What kind of thing this is, in dashed mono ("Ask", "This week", "Verified member"). */
export const Flag = ({ className, ...rest }: React.ComponentProps<"span">) => <span {...rest} className={cn("twc-flag", className)} />;

/**
 * How many wait or are new; nothing at 0, "99+" past 99. Decorative: say the number in words beside it. `inline` is a
 * number inside a sentence instead ("Please fix 3 answers"): read with it, 0 included, rolling as it changes.
 */
export function Count({ value, tone = "ok", size = "md", inline, className }: { value: number; tone?: "ok" | "pending"; size?: "sm" | "md"; inline?: boolean; className?: string }) {
  if (inline) return <span className={cn("ui-count--inline", className)}><Changing value={value} roll>{value}</Changing></span>;
  if (!(value > 0)) return null;
  return (
    <span aria-hidden className={cn("ui-count", tone === "pending" && "ui-count--pending", size === "sm" && "ui-count--sm", className)}>
      <Changing value={value} roll>{value > 99 ? "99+" : value}</Changing>
    </span>
  );
}

/** A big number over what it counts. `null` while it isn't known. */
export function Stat({ value, label, className }: { value: number | null; label: React.ReactNode; className?: string }) {
  return (
    <p className={cn("ui-stat", className)}>
      <span className="ui-stat__n">{value === null ? "–" : <Changing value={value} roll>{value}</Changing>}</span>
      <span className="twc-eyebrow">{label}</span>
    </p>
  );
}
