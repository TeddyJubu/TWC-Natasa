// When the builder draws itself for a finger: the same two media queries twc-automations.css uses.
import * as React from "react";

/** A phone's width, or any screen used by touch: the canvas zooms, a swipe looks around, and a chosen card is dragged. */
export const TOUCH = "(max-width: 640px), (pointer: coarse)";
/** A phone's width (twc-app.css's phone rules): Save sits at the foot of the screen while there is something to save. */
export const PHONE = "(max-width: 640px)";

function useMedia(query: string) {
  const watch = React.useCallback((changed: () => void) => {
    const list = window.matchMedia?.(query);
    list?.addEventListener?.("change", changed);
    return () => list?.removeEventListener?.("change", changed);
  }, [query]);
  return React.useSyncExternalStore(watch, () => window.matchMedia?.(query).matches ?? false, () => false);
}
export const useTouch = () => useMedia(TOUCH);
export const usePhone = () => useMedia(PHONE);
