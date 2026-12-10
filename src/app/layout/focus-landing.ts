import * as React from "react";

type Landing = { from: Element | null; pick: () => HTMLElement | null | undefined; until: number };

/** A landing that hasn't happened in this long is let go: whatever took focus meanwhile is hers. */
const PATIENCE_MS = 10_000;

/**
 * Where focus lands when the control she used leaves the page with its answer: a Save that closes its bar, a Send that
 * turns into "Sent.", a "Mark all read" that has nothing left to mark (TWCN-21, MEM-1). Call `land(pick)` when the action
 * succeeds (or, for one that answers at once, when it runs); `pick` names the element that stays or arrives. Once the
 * control has gone and focus has fallen to the body, the next render focuses that element. While focus is still on the
 * control it waits (for at most 10 s); if she has moved on to anything else, it does nothing, so she keeps her place.
 */
export function useFocusLanding() {
  const pending = React.useRef<Landing | null>(null);
  const settle = React.useCallback(() => {
    const landing = pending.current;
    if (!landing) return;
    if (Date.now() > landing.until) { pending.current = null; return; }
    const active = document.activeElement;
    const lost = !active || active === document.body || !active.isConnected;
    if (!lost) {
      if (active !== landing.from) pending.current = null;
      return;
    }
    // One that isn't there yet, or can't take focus yet (still disabled while the answer renders), gets the next render.
    const target = landing.pick();
    target?.focus();
    if (target && document.activeElement === target) pending.current = null;
  }, []);
  React.useLayoutEffect(settle);
  return React.useCallback((pick: Landing["pick"]) => {
    pending.current = { from: document.activeElement, pick, until: Date.now() + PATIENCE_MS };
    settle();
  }, [settle]);
}
