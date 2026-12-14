import * as React from "react";

/**
 * While `on`, gives the page the bar's height (`--twc-savebar-h`, read by the page's `scroll-padding-bottom` in
 * save-bar.css), so a focused field never scrolls under it, however it wraps. `height` measures it, offset included.
 */
export function useSavebarHeight(ref: React.RefObject<HTMLElement | null>, on: boolean, height: (el: HTMLElement) => number) {
  const measureRef = React.useRef(height);
  React.useEffect(() => { measureRef.current = height; });
  React.useEffect(() => {
    const el = ref.current, root = document.documentElement;
    if (!on || !el || typeof ResizeObserver === "undefined") return undefined;
    const measure = () => root.style.setProperty("--twc-savebar-h", `${Math.ceil(measureRef.current(el))}px`);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => { watch.disconnect(); root.style.removeProperty("--twc-savebar-h"); };
  }, [ref, on]);
}
