import * as React from "react";
import { useIsFetching } from "@tanstack/react-query";
import { cameBack } from "@/app/layout/hash-landing";

/** How long the page must have fetched nothing before the card is let go. */
const QUIET_MS = 1500;
const LET_GO = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

const hashTarget = () => {
  try {
    const id = decodeURIComponent(window.location.hash.slice(1));
    return id ? document.getElementById(id) : null;
  } catch {
    return null;
  }
};

/**
 * The address's #card kept at the top of the window while the page settles (ADM-2): the router scrolls to it on
 * arrival, before the cards above it have read their data and taken their height, so it would end up far below
 * (a link to #settings, the last card). Each change of height puts it back, until
 * the page has fetched nothing for a moment or she scrolls, taps or types herself. Back and Forward keep her own place.
 */
export function useSettledHash(ready: boolean) {
  const fetching = useIsFetching();
  const [held, setHeld] = React.useState(() => !cameBack());
  React.useEffect(() => {
    if (!ready || !held) return undefined;
    const target = hashTarget();
    if (!target) {
      setHeld(false);
      return undefined;
    }
    const pin = () => target.scrollIntoView?.({ block: "start" });
    pin();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(pin) : null;
    observer?.observe(document.body);
    const letGo = () => setHeld(false);
    for (const e of LET_GO) window.addEventListener(e, letGo, { passive: true });
    const timer = fetching ? undefined : setTimeout(letGo, QUIET_MS);
    return () => {
      observer?.disconnect();
      for (const e of LET_GO) window.removeEventListener(e, letGo);
      clearTimeout(timer);
    };
  }, [ready, held, fetching]);
}
