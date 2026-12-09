// The site's service worker (TWCN-19, PR 4; docs/agents/notifications.md): browser push only. It shows a push as a
// notification and opens its page when she taps it. No fetch handler and no cache, on purpose: it never answers a
// request, so it can never serve a stale page. A push carries one fixed line and a path on this site, nothing private.
const TITLE = "The Women’s Collective";
const BODY = "You have a new notification from The Women’s Collective";

const samePath = (url) => (typeof url === "string" && url.startsWith("/") && !url.startsWith("//") && !url.startsWith("/\\") ? url : "/account");

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const url = samePath(data.url);
  event.waitUntil(self.registration.showNotification(TITLE, {
    body: BODY,
    icon: "/favicon.png",
    tag: typeof data.tag === "string" ? data.tag : "twc",
    data: { url },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(samePath(event.notification.data && event.notification.data.url), self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
    const open = windows.find((w) => w.url === target);
    return open ? open.focus() : self.clients.openWindow(target);
  }));
});
