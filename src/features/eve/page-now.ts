// The admin page she is on as the chat sends it with her message: its address, the search it was opened with, and the
// Gmail message open on it. The server reads it against the pages it knows (page-context.ts) before Eve is told any of it.
import * as React from "react";
import { hasUnsavedWork } from "@/app/layout/unsaved-work";

export type PageNow = { path: string; q?: string; message?: string; unsaved?: true };

/** The one open record no address names: the message open in Mail. */
let openMessage: string | null = null;
/** Mail says which message is open, while it is. */
export function useOpenMessage(id: string | null): void {
  React.useEffect(() => {
    openMessage = id;
    return () => { openMessage = null; };
  }, [id]);
}

/** Read when she sends: Eve's dock lives outside the router, so the address is the window's own. */
export function pageNow(): PageNow | undefined {
  if (typeof window === "undefined") return undefined;
  const { pathname: path, search } = window.location;
  if (!/^\/(?:admin(?:\/|$)|account\/?$)/.test(path)) return undefined;
  const q = new URLSearchParams(search).get("q")?.trim();
  return { path, ...(q ? { q: q.slice(0, 200) } : {}), ...(openMessage ? { message: openMessage } : {}), ...(hasUnsavedWork() ? { unsaved: true as const } : {}) };
}
