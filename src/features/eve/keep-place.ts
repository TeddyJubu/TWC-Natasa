import * as React from "react";

/**
 * Keeps the last lines on show above the message field while the log changes height: a phone's keyboard, or a message
 * growing a line. It works from where she was before the change, since a taller log at its end has already been moved
 * by the browser. A closed chat has no height and no place of its own: opened again, it is where she left it.
 */
export function useKeepPlace(log: React.RefObject<HTMLElement | null>) {
  React.useEffect(() => {
    const el = log.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let height = el.clientHeight;
    let top = el.scrollTop;
    const moved = () => { if (el.clientHeight === height) top = el.scrollTop; };
    const watch = new ResizeObserver(() => {
      if (!el.clientHeight) return;
      el.scrollTop = top + height - el.clientHeight;
      height = el.clientHeight;
      top = el.scrollTop;
    });
    el.addEventListener("scroll", moved);
    watch.observe(el);
    return () => { el.removeEventListener("scroll", moved); watch.disconnect(); };
  }, [log]);
}
