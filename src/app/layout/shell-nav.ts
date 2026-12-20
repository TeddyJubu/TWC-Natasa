// The internal pages' navigation: AppShell's sidebar and tabs (the admin pages), and which card is in view on /account
// (src/features/account/AirShell.tsx).
import * as React from "react";
import type { IconName } from "./icons";

/** The admin pages. `/admin/forms/edit` stands for any one form's edit page, `/admin/automations/edit` for any one automation's builder. */
export type ShellPage = "/admin" | "/admin/forms" | "/admin/forms/edit" | "/admin/automations/edit" | `/admin/${AdminSection}`;
/**
 * `members`: a card a declined account doesn't get (/account shows her only the head and Account settings). `business`: a
 * card /account draws only for a Business member (or one who still has messages from when she was), named by AirShell's `leads`.
 * `proven`: one it draws only once an admin's session has passed two-step sign-in. `billing`: only while there is a
 * membership payment of hers to manage, named by AirShell's `billing`.
 */
export type NavItem = { label: string; icon: IconName; to: "/account"; hash: string; members?: true; business?: true; proven?: true; billing?: true };

/** The small section an admin's /account ends with, before Account settings: the way to /admin, and Eve. */
const ADMIN_CORNER: NavItem = { label: "Admin and Eve", icon: "shield-check", to: "/account", hash: "admin", proven: true };

/** /account's cards, in page order: every section the page draws for her (account-route.test.tsx checks each one is there). */
export const MY_ACCOUNT: NavItem[] = [
  { label: "Profile", icon: "circle-user-round", to: "/account", hash: "profile" },
  { label: "Visibility", icon: "eye", to: "/account", hash: "visibility", members: true },
  { label: "Your lexicon", icon: "notebook-pen", to: "/account", hash: "lexicon", members: true },
  { label: "This week’s question", icon: "circle-help", to: "/account", hash: "weekly", members: true },
  { label: "Directory card", icon: "id-card", to: "/account", hash: "directory-card", members: true },
  { label: "In your words", icon: "pencil", to: "/account", hash: "words", members: true },
  { label: "Where you belong", icon: "map-pin", to: "/account", hash: "where", members: true },
  { label: "Membership", icon: "badge-check", to: "/account", hash: "membership", members: true },
  { label: "Events", icon: "calendar-days", to: "/account", hash: "events", members: true },
  { label: "Members’ calendar", icon: "calendar", to: "/account", hash: "calendar-feed", members: true },
  { label: "Your market", icon: "tag", to: "/account", hash: "market", members: true },
  { label: "Headshot session", icon: "camera", to: "/account", hash: "headshot", members: true },
  { label: "Guestbook", icon: "message-circle", to: "/account", hash: "guestbook", members: true },
  { label: "Introductions", icon: "users", to: "/account", hash: "introductions", members: true },
  { label: "Messages and profile stats", icon: "inbox", to: "/account", hash: "leads", members: true, business: true },
  ADMIN_CORNER,
  { label: "Account settings", icon: "lock", to: "/account", hash: "settings" },
];
/** /account's cards for an admin who has no membership, in page order: her own details and what the club's tools give her. */
export const ADMIN_ACCOUNT: NavItem[] = [
  { label: "Profile", icon: "circle-user-round", to: "/account", hash: "profile" },
  { label: "Your lexicon", icon: "notebook-pen", to: "/account", hash: "lexicon" },
  { label: "This week’s question", icon: "circle-help", to: "/account", hash: "weekly", proven: true },
  { label: "Your details", icon: "id-card", to: "/account", hash: "directory-card" },
  { label: "In your words", icon: "pencil", to: "/account", hash: "words" },
  { label: "Members’ calendar", icon: "calendar", to: "/account", hash: "calendar-feed", proven: true },
  { label: "Your market", icon: "tag", to: "/account", hash: "market", proven: true },
  { label: "Membership billing", icon: "badge-check", to: "/account", hash: "billing", billing: true },
  ADMIN_CORNER,
  { label: "Account settings", icon: "lock", to: "/account", hash: "settings" },
];
/**
 * The account menu's items for her, the sections /account draws for her and no other. `adminOnly`: an admin who has no
 * membership; `proven`: her session has passed two-step sign-in. An admin who is a member has the member's cards and the
 * Admin section, a declined account only the cards it is shown, and `leads` (her Business messages) and `billing` (her
 * payments) are there only while /account draws them.
 */
export const accountItems = ({ declined = false, adminOnly = false, proven = false, leads = false, billing = false }: {
  declined?: boolean; adminOnly?: boolean; proven?: boolean; leads?: boolean; billing?: boolean;
}) =>
  (adminOnly ? ADMIN_ACCOUNT : MY_ACCOUNT).filter((i) => (!declined || !i.members) && (leads || !i.business) && (proven || !i.proven) && (billing || !i.billing));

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
  { label: "Inbox", icon: "mail", sections: ["inbox", "mail"] },
  // The emails that send themselves have a row of their own, not a tab under Inbox (owner's ask, 2026-12-20).
  { label: "Automations", icon: "workflow", sections: ["automations"] },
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

/** Every card /account can draw, for anyone; the ones it doesn't draw for her are simply not found on the page. */
const ANCHORS = [...new Set([...MY_ACCOUNT, ...ADMIN_ACCOUNT].map((i) => i.hash))];

/**
 * /account's card nearest the top of the viewport, or the one the URL hash names. One instance per page (in AirShell),
 * so opening the menu never re-runs the arrival scroll.
 */
export function useActiveSection() {
  // Profile first, so the top card is "here" before anything scrolls.
  const [active, setActive] = React.useState(ANCHORS[0]!);
  React.useEffect(() => {
    const ids = ANCHORS;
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
      const heading = target.querySelector<HTMLElement>("h1, h2, h3");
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
    const inBand = new Set<Element>();
    // A band across the upper third: whichever anchored card crosses it is "here".
    const observer = new IntersectionObserver(
      (entries) => {
        if (atEnd()) return setActive(last!.id);
        // Several crossing at once (a jump): the lowest one, the card she arrived at; of two side by side (the
        // tools from md) the first in page order.
        const hits = entries.filter((e) => e.isIntersecting);
        const here = hits.reduce<IntersectionObserverEntry | undefined>((a, e) => {
          if (!a) return e;
          const lower = e.boundingClientRect.top - a.boundingClientRect.top;
          return lower > 1 || (lower > -1 && e.target.compareDocumentPosition(a.target) & Node.DOCUMENT_POSITION_FOLLOWING) ? e : a;
        }, undefined);
        for (const e of entries) { if (e.isIntersecting) inBand.add(e.target); else inBand.delete(e.target); }
        if (here) return setActive(here.target.id);
        // A section inside another left the band (this week's question, scrolling back up to the lexicon around it).
        const around = [...inBand].filter((el) => entries.some((e) => el.contains(e.target)));
        if (around.length) setActive(around.at(-1)!.id);
      },
      { rootMargin: "-25% 0px -65% 0px" },
    );
    for (const el of els) observer.observe(el);
    return () => {
      window.removeEventListener("hashchange", fromHash);
      window.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, []);
  return active;
}

