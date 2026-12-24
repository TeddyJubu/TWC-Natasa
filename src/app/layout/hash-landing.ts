import * as React from "react";

// Long enough for what a page reads after it opens; later growth is left alone.
const WATCH_MS = 5000;
const HERS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/**
 * A page opened at a section (/#letter, from another page or a new tab) lands on it. The browser scrolls there once, as
 * the page first stands; what loads after that above the section (events, members) pushes it down, out of sight. So while
 * the page is still growing the section is brought back, until she scrolls, taps or types herself.
 */
export function useHashLanding(pathname: string) {
  React.useEffect(() => {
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
