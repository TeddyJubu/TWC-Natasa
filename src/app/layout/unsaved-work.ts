// Whether the open page has unsaved work, as its editors' guards say (unsaved-guard.ts), for what lives outside the page: Eve's chat.
import * as React from "react";

const held = new Set<object>();
const watchers = new Set<() => void>();
const changed = () => { for (const tell of watchers) tell(); };

/** An editor has unsaved work until the returned function is called. */
export function holdUnsavedWork(): () => void {
  const mine = {};
  held.add(mine);
  changed();
  return () => { held.delete(mine); changed(); };
}

export const hasUnsavedWork = (): boolean => held.size > 0;
const watch = (tell: () => void) => {
  watchers.add(tell);
  return () => { watchers.delete(tell); };
};
export const useUnsavedWork = (): boolean => React.useSyncExternalStore(watch, hasUnsavedWork, () => false);
