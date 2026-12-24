// The one mark that slides to the chosen choice in a row (tabs, pills, the sidebar). The row draws it as its last child,
// `<span aria-hidden className="ui-slide" />`; this measures the chosen one and leaves its box on the row as --slide-x/-y/-w/-h. Until it has (the
// server's HTML, no JavaScript) the row has no `data-slide`, and the chosen choice draws its own mark (slide.css).
import * as React from "react";

type Box = { x: number; y: number; w: number; h: number };
const CHOSEN = ':is([aria-selected="true"], [aria-pressed="true"], [aria-current="page"], [aria-current="true"], label:has(> input:checked))';

/** Where a named row's mark was when its page left, so the same row on the next page slides on from there. */
const left = new Map<string, { box: Box; at: number }>();
const FRESH_MS = 400;

/** `name` is for a row of links: each page draws the row anew, and the name is how it knows itself. */
export function useSlide(ref: React.RefObject<HTMLElement | null>, name?: string) {
  const place = React.useRef<(() => void) | null>(null);
  React.useLayoutEffect(() => {
    const row = ref.current;
    if (!row) return undefined;
    const before = name ? left.get(name) : undefined;
    let was = before && performance.now() - before.at < FRESH_MS ? before.box : null;
    let at: HTMLElement | null = null;
    const write = (box: Box) => { for (const k of ["x", "y", "w", "h"] as const) row.style.setProperty(`--slide-${k}`, `${box[k]}px`); };
    const measure = (on: HTMLElement | null): Box | null => (on?.offsetWidth ? { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight } : null);
    const go = () => {
      const on = row.querySelector<HTMLElement>(CHOSEN), now = measure(on), same = on === at;
      at = on;
      if (!now) { delete row.dataset.slide; was = null; return; }
      if (was && was.x === now.x && was.y === now.y && was.w === now.w && was.h === now.h && row.dataset.slide) return;
      // Along one line it slides to another choice; to another line of a wrapped row, the first time, or when the same
      // choice only changed its size (the window, a count), it is simply there.
      const slides = was !== null && !same && (was.y === now.y || was.x === now.x);
      if (slides && !row.dataset.slide) { row.dataset.slide = "still"; write(was!); void row.offsetWidth; }
      row.dataset.slide = slides ? "go" : "still";
      write(now);
      was = now;
    };
    go();
    place.current = go;
    const chosen = new MutationObserver(go);
    chosen.observe(row, { subtree: true, attributes: true, attributeFilter: ["aria-selected", "aria-pressed", "aria-current"] });
    // A font arriving, a count changing or the window turning: the mark keeps to its choice.
    const size = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(go);
    size?.observe(row);
    row.querySelectorAll("button, a, label").forEach((el) => size?.observe(el));
    return () => {
      chosen.disconnect(); size?.disconnect(); place.current = null;
      if (name && was) left.set(name, { box: was, at: performance.now() });
    };
  }, [ref, name]);
  React.useLayoutEffect(() => { place.current?.(); });
}

/** Left and Right (Up and Down too in a column), Home and End move between a row's choices; Tab still stops at each. */
/** Arrow keys between a row's choices: ←/→ on a row, ↑/↓ only on a list that runs down, so a row never takes the page's scroll keys. */
export function moveAlong(e: React.KeyboardEvent<HTMLElement>, down = false) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), a[href]")];
  const at = all.indexOf(e.target as HTMLElement);
  if (at < 0) return;
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1, ...(down && { ArrowDown: at + 1, ArrowUp: at - 1 }) }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  all[(to + all.length) % all.length]!.focus();
}
