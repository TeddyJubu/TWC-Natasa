// Chip, Flag and Count: the small marks beside a name. Look and motion: chip.css.
import * as React from "react";
import { cn } from "@/index";
import { Changing } from "./change";

/**
 * What a chip's colour says, the same everywhere: `pending` waits on someone (butter), `ok` is settled (ink), `no` is a
 * refusal (wine), `open` takes answers now (lime), `always` never closes (mint), `featured` is the one picked out this
 * week (butter). The rest is a plain fact: `muted` on white, `outline` on whatever it sits on.
 */
export type ChipTone = "pending" | "ok" | "no" | "open" | "always" | "featured" | "muted" | "outline";
const TONE: Record<ChipTone, string> = {
  pending: "twc-chip--pending", ok: "twc-chip--ok", no: "twc-chip--no", open: "twc-chip--open", always: "twc-chip--always", featured: "twc-chip--featured", muted: "", outline: "twc-chip--ring",
};

/** `status` is the tracked capitals of a row's state; `tag` is a sentence-case fact ("Coffee", "60 min", "Cancelled"). */
export function Chip({ tone = "muted", look = "status", className, children, ...rest }: { tone?: ChipTone; look?: "status" | "tag" } & React.ComponentProps<"span">) {
  return <span {...rest} className={cn("twc-chip", look === "status" && "twc-chip--caps", TONE[tone], className)}><Changing>{children}</Changing></span>;
}

/**
 * What kind of thing this is, in dashed mono ("Ask", "This week", "Verified member"). `look="solid"` fills it with ink for the
 * one kind that must not be missed or mistaken for a plan: "Admin", on an account that runs the club.
 */
export const Flag = ({ className, look = "dashed", ...rest }: { look?: "dashed" | "solid" } & React.ComponentProps<"span">) => (
  <span {...rest} className={cn("twc-flag", look === "solid" && "twc-flag--solid", className)} />
);

/** How many wait or are new; nothing at 0, "99+" past 99. `quiet` is the bare number, for a list where only one count asks for her. Decorative: say the number in words beside it. */
export function Count({ value, tone = "ok", size = "md", className }: { value: number; tone?: "ok" | "pending" | "quiet"; size?: "sm" | "md"; className?: string }) {
  if (!(value > 0)) return null;
  return (
    <span aria-hidden className={cn("ui-count", tone !== "ok" && `ui-count--${tone}`, size === "sm" && "ui-count--sm", className)}>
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
