import * as React from "react";

/** How long a "Saved" floats before the bar goes back to the form's end. */
const SAVED_MS = 4000;

/**
 * A form editor's save bar (`air-formbar`, twc-app.css). From lg it sticks to the window's foot. Below lg the Eve
 * button floats there, so the bar rests at the form's end and floats just above Eve only while it has something to say:
 * `active` (unsaved words, a save in flight or refused), or `saved`, for a moment after one. While it floats, the page
 * keeps its height clear under a focused field (`--twc-savebar-h`).
 */
export function useFormBar(active: boolean, saved: boolean) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [fresh, setFresh] = React.useState(false);
  React.useEffect(() => {
    if (!saved || active) return;
    setFresh(true);
    const rest = setTimeout(() => setFresh(false), SAVED_MS);
    return () => { clearTimeout(rest); setFresh(false); };
  }, [saved, active]);
  const floats = active || fresh;
  React.useEffect(() => {
    const el = ref.current, root = document.documentElement;
    if (!floats || !el || typeof ResizeObserver === "undefined") return;
    const measure = () => root.style.setProperty("--twc-savebar-h", `${Math.ceil(el.offsetHeight + (parseFloat(getComputedStyle(el).bottom) || 0)) + 12}px`);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => { watch.disconnect(); root.style.removeProperty("--twc-savebar-h"); };
  }, [floats]);
  return { ref, "data-floats": floats || undefined };
}
