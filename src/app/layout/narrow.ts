import * as React from "react";

// Below 78rem (the sidebar, the room kept for Eve and the events table at its natural width, about 1220px) an admin
// table has no room for its columns: its rows are drawn as a list of stacked rows instead (one or the other, never
// both). The events, RSVPs, bookings and members lists all switch here.
export const NARROW = "not all and (min-width: 78rem)";
const watchNarrow = (changed: () => void) => {
  const query = window.matchMedia?.(NARROW);
  query?.addEventListener?.("change", changed);
  return () => query?.removeEventListener?.("change", changed);
};
export const useNarrow = () => React.useSyncExternalStore(watchNarrow, () => window.matchMedia?.(NARROW).matches ?? false, () => false);
