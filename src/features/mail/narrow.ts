import * as React from "react";

// Below lg the panes don't fit beside the admin sidebar: the list, then the conversation, one at a time.
const NARROW = "not all and (min-width: 64rem)";
const watchNarrow = (changed: () => void) => {
  const query = window.matchMedia?.(NARROW);
  query?.addEventListener?.("change", changed);
  return () => query?.removeEventListener?.("change", changed);
};
export const useNarrow = () => React.useSyncExternalStore(watchNarrow, () => window.matchMedia?.(NARROW).matches ?? false, () => false);
