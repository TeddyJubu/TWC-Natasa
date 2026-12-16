// Button and IconButton. Look and motion: button.css; the knobs: tokens.css.
import * as React from "react";
import { cn } from "@/index";
import { buttonClass, type ButtonLook } from "./button-class";

export function Spinner({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" aria-hidden className={cn("ui-spin", className)}>
      <circle cx="12" cy="12" r="9" opacity={0.25} /><path d="M12 3a9 9 0 0 1 9 9" />
    </svg>
  );
}

/** A check that draws itself once. */
export function Tick({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={cn("ui-tick", className)}>
      <path pathLength={1} d="M5 12.5 10 17.5 19.5 7" />
    </svg>
  );
}

export type ButtonProps = ButtonLook & React.ComponentProps<"button"> & {
  /** Its work is running: a spinner joins the label, and it stays focusable but does nothing when pressed. */
  busy?: boolean;
  /** The label while `busy` ("Saving…"); without one the label stays. */
  busyLabel?: React.ReactNode;
  /** Its work has just finished: a check draws itself beside the label. The page decides when to take it away. */
  done?: boolean;
};

/** `type` is "button" unless it is given: a form's own button says `type="submit"`. */
export function Button({ variant, size, busy, busyLabel, done, className, onClick, children, type = "button", ...rest }: ButtonProps) {
  const label = busy && busyLabel !== undefined ? busyLabel : children;
  // The label it turns into, when it is words: its box keeps that one's width too, so busy and back move nothing (button.css).
  const other = busyLabel === undefined ? undefined : busy ? children : busyLabel;
  const alt = typeof other === "string" || typeof other === "number" ? String(other) : undefined;
  return (
    <button
      {...rest} type={type} className={buttonClass({ variant, size }, className)}
      {...(busy && { "aria-busy": true, "aria-disabled": true })}
      onClick={busy ? (e) => e.preventDefault() : onClick}
    >
      {busy ? <span className="ui-mark"><Spinner /></span> : done && <span className="ui-mark"><Tick /></span>}
      {alt === undefined ? label : <span className="ui-btn-label" data-alt={alt} data-busy={busy || undefined}><span>{label}</span></span>}
    </button>
  );
}

export type IconButtonProps = Omit<React.ComponentProps<"button">, "aria-label" | "children"> & {
  /** What it does, in words: its accessible name, and its tooltip. */
  label: string;
  /** `ring` is the outlined circle; `plain` has no edge, for a row's end; `solid` is an ink disc (Send); `corner` a small ink
   *  disc on a picture's corner (remove it), 28px with a 44px reach. */
  look?: "ring" | "plain" | "solid" | "corner";
  /** Which way its icon leans under the pointer: an arrow the way it goes, a close a quarter turn. */
  lean?: "left" | "right" | "turn";
  /** Its work is running: a spinner takes the icon's place, and it keeps the focus but does nothing when pressed. */
  busy?: boolean;
  children: React.ReactNode;
};
const LOOK = { plain: "air-icon-btn--sm", solid: "air-icon-btn--solid", corner: "air-icon-btn--corner" } as const;
export function IconButton({ label, look = "ring", lean, busy, className, type = "button", onClick, children, ...rest }: IconButtonProps) {
  return (
    <button
      title={label} {...rest} type={type} aria-label={label} data-lean={lean} className={cn("air-icon-btn", look !== "ring" && LOOK[look], className)}
      {...(busy && { "aria-busy": true, "aria-disabled": true })} onClick={busy ? (e) => e.preventDefault() : onClick}
    >
      {busy ? <span className="ui-mark"><Spinner /></span> : children}
    </button>
  );
}
