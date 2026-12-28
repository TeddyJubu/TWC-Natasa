// Loading, Skeleton, QueryGate and PendingLine: what stands where something is on its way. Look: loading.css.
import * as React from "react";
import { useRouterState } from "@tanstack/react-router";
import { cn } from "@/index";
import { Spinner } from "./button";
import { LoadError } from "./notice";

/** How long anything may take before the page says it is waiting, so a quick answer shows nothing at all. */
export const LOADING_DELAY_MS = 300;
/** The same for a whole page on its way: the one being left stays, so there is less to explain. */
export const PENDING_DELAY_MS = 400;

/** True once `on` has held for `ms`. */
function useLate(on: boolean, ms: number) {
  const [late, setLate] = React.useState(false);
  React.useEffect(() => {
    if (!on) return setLate(false);
    const timer = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return on && late;
}

/** "Loading…" in one quiet line. It holds its place from the start, shows after a moment, and is read out once. */
export function Loading({ children = "Loading…", className }: { children?: React.ReactNode; className?: string }) {
  const late = useLate(true, LOADING_DELAY_MS);
  return <p role="status" className={cn("ui-loading", className)}>{late && <span><Spinner />{children}</span>}</p>;
}

/** How many stone bars each shape draws (loading.css places them). */
const PARTS = { row: 3, card: 3, strip: 0, post: 7 } as const;
export type SkeletonShape = keyof typeof PARTS;

/**
 * Stone shapes in the place of a list on its way, as many and as tall as what comes, so nothing jumps when it lands.
 * `row` is a line of a list with a face, `card` a directory card, `strip` an event's, `post` a feed post (the first with a
 * photo). `label` is read out once. Put them where the list goes: `className` takes its grid.
 */
export function Skeleton({ shape = "row", count = 3, label = "Loading…", className }: { shape?: SkeletonShape; count?: number; label?: string; className?: string }) {
  const late = useLate(true, LOADING_DELAY_MS);
  return (
    <div className={cn("ui-skel", className)}>
      <p role="status" className="sr-only">{late && label}</p>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} aria-hidden className={`ui-skel__${shape}`}>{Array.from({ length: PARTS[shape] }, (_, j) => <i key={j} />)}</div>
      ))}
    </div>
  );
}

type Read<T> = { data: T | undefined; isError: boolean; error?: unknown; refetch: () => unknown };

/**
 * What a read shows until its data is in: a quiet line (`rows`: that many skeleton rows, in `shape`), then "We couldn’t
 * load …" with a Try again that keeps its place, and the focus, while it tries. A refresh that fails keeps the data and
 * says so above it. `children` may be a function of the data. `problem` is the server's own sentence, when the page shows
 * that instead. `wait` is the page's own stand-in while the read is on its way, for a shape no skeleton draws.
 */
export function QueryGate<T>({ query, what, problem, rows, shape, wait, children }: {
  query: Read<T>; what: string; problem?: string; rows?: number; shape?: SkeletonShape; wait?: React.ReactNode; children: React.ReactNode | ((data: T) => React.ReactNode);
}) {
  // A retry turns the read from failed to pending: remembered, so the button she pressed isn't swapped for "Loading…".
  const [failed, setFailed] = React.useState(false);
  if (failed !== query.isError && (query.isError || query.data !== undefined)) setFailed(query.isError);
  const error = (latest: string) => <LoadError message={problem ?? `We couldn’t load ${latest}${what} right now.`} error={query.error} onRetry={() => query.refetch()} />;
  if (query.data === undefined) {
    if (failed || query.isError) return error("");
    if (wait !== undefined) return <>{false}{wait}</>; // in the data's own place below, so a piece drawn in both stays, with what she typed
    return rows ? <Skeleton shape={shape} count={rows} label={`Loading ${what}…`} /> : <Loading className="py-4">Loading {what}…</Loading>;
  }
  return <>{query.isError && error("the latest ")}{typeof children === "function" ? children(query.data) : children}</>;
}

/**
 * The root's one pending line (audit A-32, A-44): while the next page's loaders run past `PENDING_DELAY_MS`, a still
 * ink line at the top of the window and "Loading the page…" in a status region; the page being left stays as it is.
 */
export function PendingLine() {
  const shown = useLate(useRouterState({ select: (s) => s.status === "pending" }), PENDING_DELAY_MS);
  return (
    <div role="status" className="twc-pending" data-shown={shown || undefined}>
      <span className="sr-only">{shown ? "Loading the page…" : ""}</span>
    </div>
  );
}
