import * as React from "react";
import type { RouterHistory } from "@tanstack/react-router";

// Long enough for what a page reads after it opens; later growth is left alone.
const WATCH_MS = 5000;
const HERS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** This document came from a reload, or from Back or Forward out of another site. */
function openedAgain() {
  const [entry] = performance.getEntriesByType?.("navigation") ?? [];
  return !!entry && ["reload", "back_forward"].includes((entry as PerformanceNavigationTiming).type);
}

/**
 * A page opened at a section (/#letter, from another page or a new tab) lands on it. The browser scrolls there once, as
 * the page first stands; what loads after that above the section (events, members) pushes it down, out of sight. So while
 * the page is still growing the section is brought back, until she scrolls, taps or types herself. Only as she arrives:
 * a reload, Back or Forward returns to where she had scrolled, which the browser restores.
 */
let byHistory = false;
/** Whether the last move was Back or Forward, for a page that lands on its own cards (/account): her place is the browser's to restore. */
export const cameBack = () => byHistory;

export function useHashLanding(pathname: string, history: Pick<RouterHistory, "subscribe">) {
  const returning = React.useRef<boolean | null>(null);
  React.useEffect(() => history.subscribe(({ action }) => { byHistory = returning.current = action.type !== "PUSH" && action.type !== "REPLACE"; }), [history]);
  React.useEffect(() => {
    returning.current ??= openedAgain();
    if (returning.current) return;
    let id = "";
    try { id = decodeURIComponent(window.location.hash.slice(1)); } catch { /* no section has a name that can't be read */ }
    if (!id || typeof ResizeObserver !== "function") return;
    const land = () => document.getElementById(id)?.scrollIntoView({ behavior: "instant" });
    const grown = new ResizeObserver(land);
    const timer = window.setTimeout(() => stop(), WATCH_MS);
    function stop() {
      grown.disconnect();
      window.clearTimeout(timer);
      for (const kind of HERS) window.removeEventListener(kind, stop);
    }
    for (const kind of HERS) window.addEventListener(kind, stop, { passive: true });
    grown.observe(document.body);
    return stop;
  }, [pathname]);
}
