// Showcase only: what the Events specimens (src/showcase/library/events-*.tsx) wrap their real components in, so that
// nothing they draw reaches a server, and a "checked and refused" or "couldn't load" state can be shown without one.
import * as React from "react";
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SPECIMEN_SENDS_NOTHING, type Seed } from "@/showcase/Seeded";

/**
 * Specimens draw real feature components, some of which post (an RSVP, a cover upload) or read a server function on a
 * press. While this is mounted none of that leaves the page: a call to `/api/…` or a server function is refused at once,
 * as if offline, so a press shows the component's own "couldn't reach the server" state. A layout effect, so it is in
 * place before any child's effect runs.
 */
export function NothingLeaves({ children }: { children: React.ReactNode }) {
  React.useLayoutEffect(holdFetch, []);
  return <>{children}</>;
}

// One guard for every specimen on the page: the first to mount puts it in front of the browser's own fetch and the last
// to go takes it away, so specimens unmounting in any order never leave a guard (or an old one) behind.
let holders = 0;
let browserFetch: typeof window.fetch | null = null;
function holdFetch() {
  if (holders++ === 0) {
    const real = (browserFetch = window.fetch);
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
      // Only on the workbench itself: a link off it (the toolbar's Join form) starts the next page's loader while the
      // specimens are still drawn, and that read is the real page's.
      const onWorkbench = window.location.pathname === "/components";
      if (onWorkbench && url.origin === window.location.origin && (url.pathname.startsWith("/api/") || url.pathname.startsWith("/_serverFn"))) {
        return Promise.reject(new TypeError(SPECIMEN_SENDS_NOTHING));
      }
      return real(input, init);
    };
  }
  return () => {
    if (--holders === 0 && browserFetch) { window.fetch = browserFetch; browserFetch = null; }
  };
}

/** Sends the form inside once, as a press of its submit button would: for a specimen's "checked and refused" state. */
export function Submitted({ children }: { children: React.ReactNode }) {
  const box = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const page = document.scrollingElement;
    const top = page?.scrollTop ?? 0;
    box.current?.querySelector("form")?.requestSubmit();
    // The refusal moves focus to the first field it marks; the specimen page stays where it was, with nothing focused.
    requestAnimationFrame(() => {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && box.current?.contains(focused)) focused.blur();
      if (page) page.scrollTop = top;
    });
  }, []);
  return <div ref={box} className="contents">{children}</div>;
}

/**
 * Like `Seeded`, plus reads that have already failed (`failed`), so a specimen can show a component's own error state.
 * Nothing fetches: queries are off, and a mutation fails before it calls the server.
 */
export function SeededEvents({ data = [], failed = [], answer, children }: {
  data?: readonly Seed[]; failed?: readonly (readonly unknown[])[];
  /** Fills a read whose key can't be known ahead (one with today's date in it) from fixtures as it first appears. */
  answer?: (key: readonly unknown[]) => unknown;
  children: React.ReactNode;
}) {
  const [client] = React.useState(() => {
    const qc = new QueryClient({
      defaultOptions: { queries: { enabled: false, staleTime: Infinity, gcTime: Infinity, retry: false, refetchOnWindowFocus: false } },
      mutationCache: new MutationCache({ onMutate: () => { throw new Error(SPECIMEN_SENDS_NOTHING); } }),
    });
    for (const [key, value] of data) qc.setQueryData(key, value);
    for (const key of failed) {
      qc.getQueryCache().build(qc, { queryKey: key }).setState({
        status: "error", fetchStatus: "idle", error: new Error("We couldn’t load this right now."), errorUpdatedAt: Date.now(), errorUpdateCount: 1,
      });
    }
    if (answer) {
      qc.getQueryCache().subscribe((event) => {
        if (event.type !== "added" || event.query.state.data !== undefined) return;
        const value = answer(event.query.queryKey);
        // After the render that asked: setting data while a component renders would update another mid-render.
        if (value !== undefined) queueMicrotask(() => qc.setQueryData(event.query.queryKey, value));
      });
    }
    return qc;
  });
  return <QueryClientProvider client={client}><NothingLeaves>{children}</NothingLeaves></QueryClientProvider>;
}

/**
 * Drawn only in the browser, as the signed-in pages are (they are client-rendered): their dates are in the viewer's own
 * zone, which the server can't know, so a server-drawn copy would never match.
 */
export function InTheBrowser({ children }: { children: React.ReactNode }) {
  const [here, setHere] = React.useState(false);
  React.useEffect(() => setHere(true), []);
  return here ? <>{children}</> : null;
}
