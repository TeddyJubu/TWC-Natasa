// The internal pages' navigation: AppShell's sidebar and tabs (the admin pages), and which card is in view on /account
// (src/features/account/AirShell.tsx).
import * as React from "react";
import type { IconName } from "./icons";

/** The internal pages. `/admin/forms/edit` stands for any one form's edit page, `/admin/automations/edit` for any one automation's builder. */
export type ShellPage = "/account" | "/admin" | "/admin/forms" | "/admin/forms/edit" | "/admin/automations/edit" | `/admin/${AdminSection}`;
/**
 * `members`: a card a declined account doesn't get (/account shows her only the head and Account settings). `business`: a
 * card /account draws only for a Business member (or one who still has messages from when she was), named by AirShell's `leads`.
 */
export type NavItem = { label: string; icon: IconName; to: "/account"; hash?: string; members?: true; business?: true };

/** /account's cards, in page order: every section the page draws for her (account-route.test.tsx checks each one is there). */
export const MY_ACCOUNT: NavItem[] = [
  { label: "Profile", icon: "circle-user-round", to: "/account", hash: "profile" },
  { label: "Visibility", icon: "eye", to: "/account", hash: "visibility", members: true },
  { label: "Where you belong", icon: "map-pin", to: "/account", hash: "where", members: true },
  { label: "Directory card", icon: "id-card", to: "/account", hash: "directory-card", members: true },
  { label: "In your words", icon: "pencil", to: "/account", hash: "words", members: true },
  { label: "Membership", icon: "badge-check", to: "/account", hash: "membership", members: true },
  { label: "Your lexicon", icon: "notebook-pen", to: "/account", hash: "lexicon", members: true },
  { label: "This week’s question", icon: "circle-help", to: "/account", hash: "weekly", members: true },
  { label: "Your market", icon: "tag", to: "/account", hash: "market", members: true },
  { label: "Headshot session", icon: "camera", to: "/account", hash: "headshot", members: true },
  { label: "Events", icon: "calendar-days", to: "/account", hash: "events", members: true },
  { label: "Members’ calendar", icon: "calendar", to: "/account", hash: "calendar-feed", members: true },
  { label: "Introductions", icon: "users", to: "/account", hash: "introductions", members: true },
  { label: "Guestbook", icon: "message-circle", to: "/account", hash: "guestbook", members: true },
  { label: "Account settings", icon: "lock", to: "/account", hash: "settings" },
  { label: "Messages and profile stats", icon: "inbox", to: "/account", hash: "leads", members: true, business: true },
];
/** /account's cards for an admin (src/features/account/AdminAccount.tsx: her own account, not a member profile). */
export const ADMIN_ACCOUNT: NavItem[] = [
  { label: "Profile", icon: "circle-user-round", to: "/account", hash: "profile" },
  { label: "Members’ calendar", icon: "calendar-days", to: "/account", hash: "calendar-feed" },
  { label: "Account settings", icon: "lock", to: "/account", hash: "settings" },
];
/**
 * The account menu's items for her: an admin's are her account's cards, a declined account gets only the cards she is
 * shown, and her Business messages are there only while /account draws them (`leads`).
 */
export const accountItems = (declined: boolean, admin = false, leads = false) =>
  admin ? ADMIN_ACCOUNT : MY_ACCOUNT.filter((i) => (!declined || !i.members) && (leads || !i.business));

/** Renamed /account anchors: an old link (in a sent email, a bookmark) still lands on its card. */
export const LEGACY_ANCHORS: Record<string, string> = { "public-card": "directory-card" };
const canonical = (hash: string) => LEGACY_ANCHORS[hash] ?? hash;
/**
 * Each section has its own page at /admin/<section>. A section's slug is also its card's id, so an old /admin#<slug>
 * link (in sent emails) forwards there.
 */
export const ADMIN_SECTIONS = ["inbox", "mail", "automations", "applications", "reviews", "bookings", "members", "photos", "newsletter", "highlights", "spotlight", "question", "guests", "events", "appointments", "zoom", "neighborhoods", "activity"] as const;
export type AdminSection = (typeof ADMIN_SECTIONS)[number];
export const isAdminSection = (s: string): s is AdminSection => (ADMIN_SECTIONS as readonly string[]).includes(s);
const SECTION_ITEMS: Record<AdminSection, { label: string; icon: IconName }> = {
  inbox: { label: "Inbox", icon: "mail" },
  mail: { label: "Mail", icon: "mail" },
  automations: { label: "Automations", icon: "workflow" },
  applications: { label: "Applications", icon: "notebook-pen" },
  reviews: { label: "Member reviews", icon: "message-circle" },
  bookings: { label: "Headshot bookings", icon: "camera" },
  members: { label: "All members", icon: "badge-check" },
  photos: { label: "Photos", icon: "camera" },
  newsletter: { label: "Newsletter", icon: "newspaper" },
  highlights: { label: "Monday Highlights", icon: "megaphone" },
  spotlight: { label: "Spotlight answers", icon: "megaphone" },
  question: { label: "Weekly question", icon: "circle-help" },
  guests: { label: "Guest waiver", icon: "handshake" },
  events: { label: "Events", icon: "calendar-days" },
  appointments: { label: "Appointments", icon: "calendar" },
  zoom: { label: "Zoom hosts", icon: "users" },
  neighborhoods: { label: "Neighborhoods", icon: "map-pin" },
  activity: { label: "Admin activity", icon: "shield-check" },
};
/** A section's name and icon. */
export const sectionItem = (section: AdminSection) => SECTION_ITEMS[section];

/** The sidebar after Home: each area opens on its first page, its other pages are tabs. `forms`: /admin/forms is the first tab. */
export type AdminArea = { label: string; icon: IconName; sections: readonly AdminSection[]; forms?: boolean };
export const ADMIN_AREAS: AdminArea[] = [
  // Automations sit beside Mail: the club's outgoing mail, sent on its own to members as they're approved or say they're going.
  { label: "Inbox", icon: "mail", sections: ["inbox", "mail", "automations"] },
  { label: "People", icon: "badge-check", sections: ["applications", "members", "photos", "newsletter", "highlights", "neighborhoods"] },
  { label: "Calendar", icon: "calendar-days", sections: ["events", "appointments", "bookings", "zoom"] },
  { label: "Forms", icon: "pencil", sections: ["reviews", "spotlight", "question", "guests"], forms: true },
];
/** The area a page belongs to: its section's, a section's own sub-page's (`/admin/automations/edit`), or Forms. */
export const areaOf = (page: ShellPage) =>
  ADMIN_AREAS.find((a) => a.sections.some((s) => page === `/admin/${s}` || page.startsWith(`/admin/${s}/`)) || (a.forms && page.startsWith("/admin/forms")));

/**
 * Puts a reader on an in-page section's heading (its first h1–h3, or the target itself when it is one), made focusable,
 * without scrolling: the anchor (or the caller) has already scrolled it into place. False when there is no heading.
 */
export function focusSectionHeading(target: HTMLElement | null) {
  const heading = target?.matches("h1, h2, h3") ? target : target?.querySelector<HTMLElement>("h1, h2, h3");
  if (!heading) return false;
  if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
  heading.focus({ preventScroll: true });
  return true;
}

/**
 * This page's anchored card nearest the top of the viewport, or the one the URL hash names. One instance per page
 * (in AppShell), so opening the drawer never re-runs the arrival scroll.
 */
export function useActiveSection(page: ShellPage) {
  // Page groups first, so the top card (Profile, Applications) is "here" before anything scrolls.
  const anchors = MY_ACCOUNT.filter((i) => i.to === page && i.hash).map((i) => i.hash!);
  const key = anchors.join(" ");
  const [active, setActive] = React.useState(anchors[0]);
  React.useEffect(() => {
    const ids = key.split(" ");
    const fromHash = () => {
      const id = canonical(window.location.hash.slice(1));
      if (ids.includes(id)) setActive(id);
    };
    // An old anchor's link: the address bar shows the card's current one.
    const old = window.location.hash.slice(1);
    if (old !== canonical(old) && ids.includes(canonical(old))) window.history.replaceState(window.history.state, "", `#${canonical(old)}`);
    fromHash();
    // Arriving at a card from the other internal page (or a fresh load): it rendered after the router's hash scroll,
    // and useRouteFocus leaves hash URLs alone, so scroll to it and, unless something already has focus, focus its heading.
    const hash = canonical(window.location.hash.slice(1));
    const target = ids.includes(hash) ? document.getElementById(hash) : null;
    if (target) {
      target.scrollIntoView?.();
      const heading = target.querySelector<HTMLElement>("h1, h2");
      if (heading && (document.activeElement === document.body || document.activeElement === null)) {
        heading.setAttribute("tabindex", "-1");
        heading.focus({ preventScroll: true });
      }
    }
    const els = ids.map((id) => document.getElementById(id)).filter((e): e is HTMLElement => !!e);
    // A short last card never reaches the band, so scrolled to the end means the last card (in page order) is "here".
    const last = els.reduce<HTMLElement | undefined>((a, e) => (!a || a.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING ? e : a), undefined);
    const atEnd = () => !!last && window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    const onScroll = () => { if (atEnd()) setActive(last!.id); };
    window.addEventListener("hashchange", fromHash);
    window.addEventListener("scroll", onScroll, { passive: true });
    // A band across the upper third: whichever anchored card crosses it is "here".
    const observer = new IntersectionObserver(
      (entries) => {
        if (atEnd()) return setActive(last!.id);
        // Several crossing at once (a jump): the lowest one, the card she arrived at; of two side by side (In your words
        // and Membership from lg) the first in page order.
        const hits = entries.filter((e) => e.isIntersecting);
        const here = hits.reduce<IntersectionObserverEntry | undefined>((a, e) => {
          if (!a) return e;
          const lower = e.boundingClientRect.top - a.boundingClientRect.top;
          return lower > 1 || (lower > -1 && e.target.compareDocumentPosition(a.target) & Node.DOCUMENT_POSITION_FOLLOWING) ? e : a;
        }, undefined);
        if (here) setActive(here.target.id);
      },
      { rootMargin: "-25% 0px -65% 0px" },
    );
    for (const el of els) observer.observe(el);
    return () => {
      window.removeEventListener("hashchange", fromHash);
      window.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [key]);
  return active;
}

