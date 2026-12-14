import * as React from "react";

/** A hook that follows one media query; `false` where there is no `matchMedia` (the tests' window). */
export const mediaHook = (query: string) => {
  const watch = (changed: () => void) => {
    const list = window.matchMedia?.(query);
    list?.addEventListener?.("change", changed);
    return () => list?.removeEventListener?.("change", changed);
  };
  return () => React.useSyncExternalStore(watch, () => window.matchMedia?.(query).matches ?? false, () => false);
};

// Below 78rem (the sidebar, the room kept for Eve and the events table at its natural width, about 1220px) an admin
// table has no room for its columns: its rows are drawn as a list of stacked rows instead (one or the other, never
// both). The events, RSVPs, bookings and members lists all switch here.
export const NARROW = "not all and (min-width: 78rem)";
export const useNarrow = mediaHook(NARROW);

/** Tailwind's `max-lg`: AppShell's menu bar instead of its sidebar, one or the other drawing what both could hold. */
export const useBelowLg = mediaHook("not all and (min-width: 64rem)");
/** Tailwind's `max-sm`: a phone. */
export const usePhone = mediaHook("not all and (min-width: 40rem)");
