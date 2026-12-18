// What opens in place: a native <details> with its mark, and "Show more". Look and motion: disclosure.css.
import * as React from "react";
import { cn } from "@/index";
import { Icon } from "./icon";
import { Button } from "./button";
import type { ButtonVariant } from "./button-class";

/** A chevron that turns over, a + that turns to ×, or a ringed + that turns to −, while its <details> is open or its button says `aria-expanded`. */
export function DisclosureMark({ look = "chevron", className }: { look?: "chevron" | "plus" | "ring"; className?: string }) {
  if (look === "ring") return <span aria-hidden className={cn("ui-disc ui-disc--ring", className)} />;
  return look === "plus" ? <span aria-hidden className={cn("ui-disc ui-disc--plus", className)} /> : <Icon name="chevron-down" className={cn("ui-disc", className)} />;
}

/**
 * `tray` a sunken panel inside an admin card; `fold` a section of a long form, its mark before its heading; `row` a line
 * of a ruled list, its mark at the end; `faq` a question in the canvas's display
 * type, its + in a ring; `line` one centred line of words, its + after the last; `ring` a line of a ruled list in small
 * type, its + in a small ring before the words, a − while open (a tier's benefits).
 */
export type DisclosureLook = "tray" | "fold" | "row" | "faq" | "line" | "ring";
export type DisclosureProps = Omit<React.ComponentProps<"details">, "children"> & {
  look?: DisclosureLook;
  /** What it says closed: words, or a row's own layout. */
  label: React.ReactNode;
  /** `faq` only: what stands before the question (its number). */
  lead?: React.ReactNode;
  /** The summary's own room in a list or a form that sets it (`fold`: its row's). */
  summaryClassName?: string;
  /** `fold` only: the heading's level (3 unless said), its words' look, and its id for a region to name itself by. */
  level?: 2 | 3 | 4;
  headingClassName?: string;
  headingId?: string;
  /** `fold` only: what stands at the row's end (who sees it, a count), read after the heading as the button's description. */
  aside?: React.ReactNode;
  children: React.ReactNode;
};

/**
 * Open and closed are the browser's own (find in page opens it; `name` closes its siblings); the height is eased where a
 * browser can. `fold` names a section, so its words are a real heading with the button inside it (below).
 */
export function Disclosure(props: DisclosureProps) {
  if (props.look === "fold") return <Fold {...props} />;
  const { look = "tray", label, lead, className, summaryClassName, level: _level, headingClassName: _hc, headingId: _hid, aside: _aside, children, ...rest } = props;
  // A + never starts a line of its own: it is tied to the last word.
  const last = typeof label === "string" ? label.lastIndexOf(" ") + 1 : 0;
  return (
    <details {...rest} className={cn("group ui-details", `ui-details--${look}`, className)}>
      <summary className={summaryClassName}>
        {look === "tray" && <><DisclosureMark className="ui-disc--quarter" />{label}</>}
        {look === "row" && <>{label}<DisclosureMark /></>}
        {look === "faq" && <>{lead}<span className="ui-details__q">{label}</span><span className="ui-details__ring"><DisclosureMark look="plus" /></span></>}
        {look === "line" && <span>{typeof label === "string" ? <>{label.slice(0, last)}<span className="whitespace-nowrap">{label.slice(last)}<DisclosureMark look="plus" /></span></> : label}</span>}
        {look === "ring" && <><DisclosureMark look="ring" /><span>{label}</span></>}
      </summary>
      {children}
    </details>
  );
}

/**
 * A section of a long form that folds away: the WAI-ARIA disclosure pattern, `<h3><button aria-expanded>`, since a heading
 * inside a `<summary>` drops out of some screen readers' list of headings (it is read as part of the button). The button
 * opens a `<details>` whose own summary is hidden, so the browser still opens and closes the body: find in page opens it,
 * `name` closes its siblings, the height eases as every Disclosure's does, and `details:not([open])` still finds a
 * closed one. The whole row is the button's to press (its `::after` covers it); what stands at its end is its description.
 */
function Fold({ label, level = 3, headingClassName, headingId, aside, className, summaryClassName, open: given, onToggle, lead: _lead, look: _look, children, ...rest }: DisclosureProps) {
  const [open, setOpen] = React.useState(!!given);
  // Like the attribute on a native <details>: a new `open` from the page wins; her own presses stand until then.
  const [was, setWas] = React.useState(given);
  if (given !== was) { setWas(given); setOpen(!!given); }
  const id = React.useId();
  const bodyId = `${id}-body`;
  const asideId = aside ? `${id}-aside` : undefined;
  const Heading = `h${level}` as "h2" | "h3" | "h4";
  return (
    <div className={cn("group ui-details ui-details--fold", className)} data-open={open || undefined}>
      <div className={cn("ui-fold__row", summaryClassName)}>
        <DisclosureMark className="ui-disc--quarter" />
        <span className="ui-fold__words">
          <Heading id={headingId} className={headingClassName}>
            <button type="button" aria-expanded={open} aria-controls={bodyId} aria-describedby={asideId} onClick={() => setOpen((o) => !o)}>{label}</button>
          </Heading>
          {aside && <span id={asideId}>{aside}</span>}
        </span>
      </div>
      <details
        {...rest} id={bodyId} open={open} className="ui-fold__body"
        onToggle={(e) => { setOpen(e.currentTarget.open); onToggle?.(e); }}
      >
        <summary hidden tabIndex={-1} />
        {children}
      </details>
    </div>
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
