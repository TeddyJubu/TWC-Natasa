import * as React from "react";

/**
 * Runs when the browser shows this page again as she left it (Back from Stripe's page, kept whole in its back/forward
 * cache), so a button left turning for a page that opened can be pressed again.
 */
export function useShownAgain(run: () => void) {
  const latest = React.useRef(run);
  React.useLayoutEffect(() => { latest.current = run; });
  React.useEffect(() => {
    const shown = (event: PageTransitionEvent) => { if (event.persisted) latest.current(); };
    window.addEventListener("pageshow", shown);
    return () => window.removeEventListener("pageshow", shown);
  }, []);
}
