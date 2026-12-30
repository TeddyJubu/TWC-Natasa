// The page's hooks: the controller through context, its reads as react-query reads, its stores as React state.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { keys, type MessagesController, type Store } from "./messages-controller.ts";

export const ControllerContext = React.createContext<MessagesController | null>(null);

export function useController(): MessagesController {
  const c = React.useContext(ControllerContext);
  if (!c) throw new Error("useController outside <MessagesPage>");
  return c;
}

/** A controller store's value, redrawn when it changes. */
export function useStore<T>(store: Store<T>): T {
  return React.useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** Her conversations, newest first. Kept current by the socket (and by asking, with none), never by the query's own clock. */
export function useConversations() {
  const c = useController();
  return useQuery({ queryKey: keys.list, queryFn: () => c.loadList(), staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false });
}

/** One conversation's messages: the newest page, then whatever arrives. Off while no conversation is open. */
export function useThread(id: string | undefined) {
  const c = useController();
  return useQuery({
    queryKey: keys.thread(id ?? ""), queryFn: () => c.loadThread(id!), staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false,
    ...(id ? {} : { enabled: false }),
  });
}

const visibleStore = {
  subscribe: (fn: () => void) => { document.addEventListener("visibilitychange", fn); return () => document.removeEventListener("visibilitychange", fn); },
  get: () => document.visibilityState !== "hidden",
};
/** The tab is in front. */
export function useVisible(): boolean {
  return React.useSyncExternalStore(visibleStore.subscribe, visibleStore.get, () => true);
}

/** A media query, live. */
export function useMedia(query: string): boolean {
  const subscribe = React.useCallback((fn: () => void) => {
    const m = window.matchMedia?.(query);
    m?.addEventListener?.("change", fn);
    return () => m?.removeEventListener?.("change", fn);
  }, [query]);
  return React.useSyncExternalStore(subscribe, () => window.matchMedia?.(query).matches ?? false, () => false);
}

/** A number that goes up every `ms`, so a "3 m ago" is drawn again. */
export function useTick(ms = 60_000): number {
  const [n, setN] = React.useState(0);
  React.useEffect(() => { const t = setInterval(() => setN((x) => x + 1), ms); return () => clearInterval(t); }, [ms]);
  return n;
}
