// A link in Eve's answer that stays on this site moves with the app's router, so the chat (its own React root, outside the
// router's context) isn't torn down by a page load. The launcher, which is inside the router, registers how to move; with
// none registered (a page outside the admin area, a test) a link is a plain link and a card's button loads the page.
import { isSitePath } from "./genui/safe";

let navigate: ((path: string) => void) | null = null;

/** Registers the router's way of moving to a site path; returns what takes it back. */
export function setSiteNavigator(go: (path: string) => void): () => void {
  navigate = go;
  return () => { if (navigate === go) navigate = null; };
}

/** A card's button: to the site path with the router, else with a page load. Never to anything that isn't a site path. */
export function openSitePath(path: unknown): void {
  if (!isSitePath(path)) return;
  if (navigate) navigate(path);
  else window.location.assign(path);
}

/**
 * A click on an answer's link. A plain left click moves with the router; a click that asks for something else (a new tab or
 * window, a download, the middle button) and a link of another kind (mailto) are left to the browser, as is every click when
 * there is no router to move with.
 */
export function followSiteLink(event: Pick<MouseEvent, "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "defaultPrevented" | "preventDefault">, href: string, target?: string | null): void {
  if (!navigate || !isSitePath(href) || event.defaultPrevented) return;
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (target && target !== "_self") return;
  event.preventDefault();
  navigate(href);
}
