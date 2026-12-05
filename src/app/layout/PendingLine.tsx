import * as React from "react";
import { useRouterState } from "@tanstack/react-router";

/** How long a navigation may wait on its loaders before the line shows, so a quick one shows nothing. */
export const PENDING_DELAY_MS = 400;

/**
 * The root's one pending line (audit A-32, A-44): while the next page's loaders run past `PENDING_DELAY_MS`, a still
 * ink line at the top of the window and "Loading the page…" in a status region; the page being left stays as it is.
 */
export function PendingLine() {
  const pending = useRouterState({ select: (s) => s.status === "pending" });
  const [shown, setShown] = React.useState(false);
  React.useEffect(() => {
    if (!pending) return setShown(false);
    const timer = setTimeout(() => setShown(true), PENDING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [pending]);
  return (
    <div role="status" className="twc-pending" data-shown={shown || undefined}>
      <span className="sr-only">{shown ? "Loading the page…" : ""}</span>
    </div>
  );
}
