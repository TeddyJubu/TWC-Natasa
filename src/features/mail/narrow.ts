import * as React from "react";
import { mediaHook, useBelowLg } from "@/app/layout/narrow";

// Below lg the panes don't fit beside the admin sidebar: the list, then the conversation, one at a time. From lg to xl
// the list and the conversation sit side by side and the mailboxes open in the drawer; the three panes need xl.
export const useNarrow = useBelowLg;
export const useBelowXl = mediaHook("not all and (min-width: 80rem)");

/**
 * Sizes the panes from their own top, so the whole mail app (the reply's Send included) is on the first screen whatever
 * sits above it: `--mail-top` is the box's distance from the top of the page, measured again when the page or what is
 * above the box changes size, and again when `layout` (which panes show) changes.
 */
export function useFitToScreen<T extends HTMLElement>(layout: string) {
  const ref = React.useRef<T>(null);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => el.style.setProperty("--mail-top", `${Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY))}px`);
    measure();
    window.addEventListener("resize", measure);
    const above = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (above && el.parentElement) above.observe(el.parentElement);
    return () => { window.removeEventListener("resize", measure); above?.disconnect(); };
  }, [layout]);
  return ref;
}
