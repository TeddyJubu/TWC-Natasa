// Choosing one of a few: filter pills, a two-way switch in words, a column of names. Look and motion: filter.css, and the
// mark that slides to the chosen one: slide.ts.
import * as React from "react";
import { cn } from "@/index";
import { Changing } from "./change";
import { moveAlong, useSlide } from "./slide";

/** `md` 44px on white, for the public pages; `sm` 36px and `xs` 32px in the signed-in tools. All are 44px on a phone. */
export type PillSize = "md" | "sm" | "xs";
export type FilterPillProps = Omit<React.ComponentProps<"button">, "aria-pressed"> & {
  pressed: boolean; size?: PillSize;
  /** `soft`: a sentence-case word on the page's ground, no edge (a composer's kinds). */
  look?: "soft";
  /** How many it would show, after its label. */
  count?: number;
};

/** One pill that is on or off: a lone answer, or one in a grid of its own. A row of them is FilterPills. */
export function FilterPill({ pressed, size = "md", look, count, className, type = "button", children, ...rest }: FilterPillProps) {
  return (
    <button {...rest} type={type} aria-pressed={pressed} className={cn("ui-pill", size !== "md" && `ui-pill--${size}`, look && `ui-pill--${look}`, className)}>
      {children}{count !== undefined && <span className="ui-pill__n"><Changing value={count} roll>{count}</Changing></span>}
    </button>
  );
}

export type FilterOption<T> = { value: T; label: React.ReactNode; count?: number; disabled?: boolean };
export type FilterPillsProps<T> = {
  /** What is being chosen, for a screen reader; or `labelledBy`, the id of words on the page that say it. */
  label?: string; labelledBy?: string;
  options: readonly FilterOption<T>[]; value: T; onChange: (value: T) => void;
  /** `pill`; `words` for a switch in a line of text, the chosen word underlined; `list` for a column of names with a bar;
   *  `chip` for plain words, the chosen one paper on a small ink pill. */
  look?: "pill" | "words" | "list" | "chip";
  size?: PillSize;
  /** `words` only: a middle dot between the words. */
  dots?: boolean;
  /** A form's own question: native radios under this name instead of buttons. */
  name?: string;
  /** On a phone the pills stay on one line that slides sideways under a fade, the chosen one in view, instead of wrapping. */
  scrolls?: boolean;
  /** On a phone the pills share the whole width: one line of up to three, else two and two, so none is left alone on a line. */
  fills?: boolean;
  className?: string;
};

export function FilterPills<T extends string | number | undefined>({ label, labelledBy, options, value, onChange, look = "pill", size = "md", dots, name, scrolls, fills, className }: FilterPillsProps<T>) {
  const row = React.useRef<HTMLDivElement & HTMLFieldSetElement>(null);
  useSlide(row);
  // A sliding row follows the choice: a tapped pill comes to the middle, and back at the first one (or with another set
  // of pills) the row starts over.
  const from = React.useRef({ value, of: options.length });
  const of = options.length;
  React.useEffect(() => {
    const el = row.current, on = el?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!scrolls || !el || !on || (from.current.value === value && from.current.of === of)) return;
    from.current = { value, of };
    const quiet = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo?.({ left: on.offsetLeft + on.offsetWidth / 2 - el.clientWidth / 2, behavior: quiet ? "auto" : "smooth" });
  }, [scrolls, value, of]);
  const words = look !== "pill";
  const inner = options.map((o, i) => {
    const key = String(o.value);
    // A word is as wide chosen (bold) as not, so its neighbours never move.
    const text = words && typeof o.label === "string" ? { "data-text": o.label } : undefined;
    const item = name ? (
      <label key={key} className="ui-word" {...text}>
        <input type="radio" name={name} value={key} checked={o.value === value} disabled={o.disabled} onChange={() => onChange(o.value)} className="sr-only" />{o.label}
      </label>
    ) : words ? (
      <button key={key} type="button" aria-pressed={o.value === value} disabled={o.disabled} onClick={() => onChange(o.value)} className="ui-word" {...text}>{o.label}</button>
    ) : (
      <FilterPill key={key} size={size} pressed={o.value === value} count={o.count} disabled={o.disabled} onClick={() => onChange(o.value)}>{o.label}</FilterPill>
    );
    return dots && i > 0 ? <React.Fragment key={key}><span aria-hidden>·</span>{item}</React.Fragment> : item;
  });
  const cls = cn("ui-picks ui-slides", words && `ui-picks--${look}`, scrolls && "ui-picks--scrolls", fills && "ui-picks--fills", className);
  const mark = <span aria-hidden className="ui-slide" />;
  return name
    ? <fieldset ref={row} className={cls}><legend className="sr-only">{label}</legend>{inner}{mark}</fieldset>
    : <div ref={row} role="group" aria-label={label} aria-labelledby={labelledBy} onKeyDown={(e) => moveAlong(e, look === "list")} className={cls}>{inner}{mark}</div>;
}
