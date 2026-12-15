import * as React from "react";

/** Whether a row that scrolls sideways is at its first or its last thing, for the arrows over it. Both false until it is measured. */
export function useScrollEnds(ref: React.RefObject<HTMLElement | null>) {
  const [ends, setEnds] = React.useState({ start: false, end: false });
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = () => {
      if (!el.clientWidth) return; // folded away: nothing to measure yet
      const next = { start: el.scrollLeft <= 2, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 2 };
      setEnds((was) => (was.start === next.start && was.end === next.end ? was : next));
    };
    read();
    el.addEventListener("scroll", read, { passive: true });
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    watch?.observe(el);
    return () => { el.removeEventListener("scroll", read); watch?.disconnect(); };
  }, [ref]);
  return ends;
}
