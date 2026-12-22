// The founding member's sign (the Star dictionary's "First light": a star inside a ring of dots) before her name, and the
// words a screen reader gets once instead of it. Look: founding.css.
import * as React from "react";
import { cn } from "@/index";

const STAR = "M50 19L52.49 43.99L65.56 34.44L56.01 47.51L81 50L56.01 52.49L65.56 65.56L52.49 56.01L50 81L47.51 56.01L34.44 65.56L43.99 52.49L19 50L43.99 47.51L34.44 34.44L47.51 43.99Z";
/** The ring's sixteen dots, a big one and a small one in turn: [x, y, r]. */
const DOTS: [number, number, number][] = [[57.8, 10.77, 4.6], [72.22, 16.74, 3.3], [83.26, 27.78, 4.6], [89.23, 42.2, 3.3], [89.23, 57.8, 4.6], [83.26, 72.22, 3.3], [72.22, 83.26, 4.6], [57.8, 89.23, 3.3],
  [42.2, 89.23, 4.6], [27.78, 83.26, 3.3], [16.74, 72.22, 4.6], [10.77, 57.8, 3.3], [10.77, 42.2, 4.6], [16.74, 27.78, 3.3], [27.78, 16.74, 4.6], [42.2, 10.77, 3.3]];

/** The sign alone, in the blue of links (`currentColor`), as large as the type it sits in (16px at the least, 28px at the most). Never read out: say it with `FoundingSaid`, or where the page already says "Founding member". */
export function FoundingSign({ className }: { className?: string }) {
  return (
    <span className={cn("ui-fsign", className)} aria-hidden title="Founding member">
      <svg viewBox="0 0 100 100" focusable="false"><path d={STAR} fill="currentColor" />{DOTS.map(([x, y, r]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill="currentColor" />)}</svg>
    </span>
  );
}

/**
 * Her name with the sign before it when `founding`, else the name as it is. The sign stays on the first word's line (the two never part, except a word too long for a phone's card, which may break), and `split` is what falls between the first word and the rest (a space, or a `<br />` where the
 * card sets the first name alone). The sign is `aria-hidden`: put `FoundingSaid` beside the heading, never in it, so her heading and links keep her name alone, unless the page says it already.
 * @example <h2><FoundingName name={card.name} founding={card.founding} /></h2>
 */
export function FoundingName({ name, founding, split = " " }: { name: string; founding?: boolean; split?: React.ReactNode }) {
  const i = name.indexOf(" ");
  if (!founding) return i < 0 || split === " " ? <>{name}</> : <>{name.slice(0, i)}{split}{name.slice(i + 1)}</>;
  return <><span className={cn("ui-fname", (i < 0 ? name.length : i) > 11 && "ui-fname--long")}><FoundingSign />{i < 0 ? name : name.slice(0, i)}</span>{i < 0 ? null : <>{split}{name.slice(i + 1)}</>}</>;
}

/** "Founding member", said once, for a screen reader: beside her heading when a sign stands before her name and the card has no badge that says it. */
export const FoundingSaid = () => <span className="sr-only">Founding member</span>;
