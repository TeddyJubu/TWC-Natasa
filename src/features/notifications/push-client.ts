// Browser push in the browser (TWCN-19, PR 4): whether this browser can, its subscription, and turning it on or off.
// The service worker (public/sw.js: push and notificationclick only, no fetch handler) is registered only when she
// turns notifications on, never on page load, so with push off on the server nothing here runs.

const b64u = (bytes: ArrayBuffer | Uint8Array) => {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Service workers, the Push API and notifications: an iPhone has them only in a home-screen web app (iOS 16.4+). */
export const pushSupported = () =>
  typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export const pushBlocked = () => pushSupported() && Notification.permission === "denied";

/** This browser's subscription, when it has one made with the site's current key (one made with an older key is dead). */
export async function currentSubscription(publicKey: string): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return null;
  const key = subscription.options.applicationServerKey;
  return key && b64u(key) !== publicKey ? null : subscription;
}

/** "Chrome on Mac", from the browser's own description: her list's name for this device. */
export function deviceLabel(ua: string): string {
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /OPR\//.test(ua) ? "Opera"
    : /Chrome\/|CriOS\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "A browser";
  const system = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android"
    : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : null;
  return system ? `${browser} on ${system}` : browser;
}

export type TurnOn = { endpoint: string; keys: { p256dh: string; auth: string }; label: string };

/**
 * Asks her browser (the permission prompt first, while her tap still counts), registers the worker and subscribes
 * with the site's key. "denied" when she or her browser said no.
 */
export async function turnOnPush(publicKey: string): Promise<TurnOn | "denied"> {
  if ((await Notification.requestPermission()) !== "granted") return "denied";
  const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  let subscription = await registration.pushManager.getSubscription();
  const key = subscription?.options.applicationServerKey;
  if (subscription && key && b64u(key) !== publicKey) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(publicKey) });
  const json = subscription.toJSON();
  return { endpoint: subscription.endpoint, keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" }, label: deviceLabel(navigator.userAgent) };
}

/** Unsubscribes this browser; its address, for the server to forget, or null when it had none. */
export async function turnOffPush(): Promise<string | null> {
  if (!pushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return null;
  await subscription.unsubscribe();
  return subscription.endpoint;
}
