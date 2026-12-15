// What opens in place: a native <details> with its mark, and "Show more". Look and motion: disclosure.css.
import * as React from "react";
import { cn } from "@/index";
import { Icon } from "./icon";
import { Button } from "./button";
import type { ButtonVariant } from "./button-class";

/** A chevron that turns over, or a + that turns to ×, while its <details> is open or its button says `aria-expanded`. */
export function DisclosureMark({ look = "chevron", className }: { look?: "chevron" | "plus"; className?: string }) {
  return look === "plus" ? <span aria-hidden className={cn("ui-disc ui-disc--plus", className)} /> : <Icon name="chevron-down" className={cn("ui-disc", className)} />;
}

/**
 * `tray` a sunken panel inside an admin card; `fold` a section of a long form, its mark before its heading; `row` a line
 * of a ruled list, its mark at the end; `faq` a question in the canvas's display
 * type, its + in a ring; `line` one centred line of words, its + after the last.
 */
export type DisclosureLook = "tray" | "fold" | "row" | "faq" | "line";
export type DisclosureProps = Omit<React.ComponentProps<"details">, "children"> & {
  look?: DisclosureLook;
  /** What it says closed: words, or a row's own layout. */
  label: React.ReactNode;
  /** `faq` only: what stands before the question (its number). */
  lead?: React.ReactNode;
  /** The summary's own room in a list or a form that sets it. */
  summaryClassName?: string;
  children: React.ReactNode;
};

/** Open and closed are the browser's own (find in page opens it; `name` closes its siblings); the height is eased where a browser can. */
export function Disclosure({ look = "tray", label, lead, className, summaryClassName, children, ...rest }: DisclosureProps) {
  // A + never starts a line of its own: it is tied to the last word.
  const last = typeof label === "string" ? label.lastIndexOf(" ") + 1 : 0;
  return (
    <details {...rest} className={cn("group ui-details", `ui-details--${look}`, className)}>
      <summary className={summaryClassName}>
        {(look === "tray" || look === "fold") && <><DisclosureMark className="ui-disc--quarter" />{label}</>}
        {look === "row" && <>{label}<DisclosureMark /></>}
        {look === "faq" && <>{lead}<span className="ui-details__q">{label}</span><span className="ui-details__ring"><DisclosureMark look="plus" /></span></>}
        {look === "line" && <span>{typeof label === "string" ? <>{label.slice(0, last)}<span className="whitespace-nowrap">{label.slice(last)}<DisclosureMark look="plus" /></span></> : label}</span>}
      </summary>
      {children}
    </details>
  );
}

/** The next few of a list that shows part of itself. Pressed again while it loads, it does nothing. `note` says how many show. */
export function ShowMore({ onClick, busy, note, variant = "outline", size, className, children = "Show more" }: {
  onClick: () => void; busy?: boolean; note?: React.ReactNode; variant?: ButtonVariant; size?: "compact"; className?: string; children?: React.ReactNode;
}) {
  return (
    <div className={cn("ui-more", className)}>
      {note && <p className="text-sm text-sb-muted">{note}</p>}
      <Button variant={variant} size={size} busy={busy} busyLabel="Loading…" onClick={onClick} className="ui-more__btn">{children}</Button>
    </div>
  );
}
