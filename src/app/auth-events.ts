import type { QueryClient } from "@tanstack/react-query";

export type AuthEvent = "SIGNED_IN" | "SIGNED_OUT" | "USER_UPDATED";

/** Root auth listener: refresh routes and caches so audience-dependent pages (e.g. /members) follow the session. */
export function handleAuthEvent(event: string, queryClient: QueryClient, invalidateRouter: () => void) {
  if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
  if (event === "SIGNED_OUT") {
    // Covers sign-outs the account page didn't start (another tab): nothing read for her is kept, public or not. Every
    // answer goes; a page still open asks again, as a visitor (audit A-72).
    void queryClient.resetQueries();
  } else {
    void queryClient.invalidateQueries();
  }
  invalidateRouter(); // last, so a loader that runs again finds nothing left to read
}

// Sign-in and sign-out happen in our own pages; they announce it here, to this tab and (BroadcastChannel) the others.
const listeners = new Set<(event: AuthEvent) => void>();
let channel: BroadcastChannel | undefined;
const getChannel = () => {
  if (!channel && typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel("twc-auth");
    channel.onmessage = (message) => listeners.forEach((listener) => listener(message.data as AuthEvent));
  }
  return channel;
};

export function emitAuthEvent(event: AuthEvent) {
  listeners.forEach((listener) => listener(event));
  getChannel()?.postMessage(event);
}

/** Subscribes to auth events from this tab and the others; returns the unsubscribe. */
export function onAuthEvent(listener: (event: AuthEvent) => void): () => void {
  listeners.add(listener);
  getChannel();
  return () => void listeners.delete(listener);
}
