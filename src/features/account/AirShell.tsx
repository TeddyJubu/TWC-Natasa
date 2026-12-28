// The members' frame for /feed, /rooms, /directory, /calendar, /zoom, /account and, signed in, /membership (DESIGN.md "Member pages"): the canvas's member
// header — the lockup on the left; Feed, Rooms, Directory, Calendar, My profile and Upgrade (Membership once she has
// Business) on the right, then her round avatar and her flags (Guest, Member or Business, and a solid Admin for any account that runs the club) opening the account menu (on a
// phone these sit beside the lockup, over the links) — the page, the Star dictionary and the canvas footer. The admin pages keep AppShell's sidebar.
// In the DOM the bell and her avatar come straight after the lockup, so a phone's Tab follows its two rows; CSS `order`
// puts them after the links where the header is one row (UX audit NAV-05). MemberFrame draws the same order.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { LOCKUP, cn, initials } from "@/index";
import { Avatar, Count, Flag, FormAlert, Icon, Img, menuRowClass, moveAlong, NavLink, Popover, PopoverPanel, PopoverTrigger } from "@/ui";
import { AppFooter } from "@/app/layout/AppLayout";
import { showInRow } from "@/app/layout/show-in-row";
import { StarDictionary } from "@/app/canvas/StarDictionary";
import { accountItems, focusSectionHeading, ownHash, useActiveSection, type NavItem } from "@/app/layout/shell-nav";
import { ring } from "@/app/layout/app-classes";
import { useSignOut } from "@/app/layout/sign-out";
import { useButtonSparkles } from "@/app/layout/sparkles";
import { ConfirmHost } from "@/app/layout/ConfirmHost";
import { viewerQuery } from "@/features/members/queries";
import { messagesUnreadQuery } from "@/features/messages/queries";
import { NotificationBell } from "@/features/notifications/Bell";
import { BackToTop } from "./BackToTop";

/** The signed-in pages on this frame. */
/** Where she is; "/members" is a member's profile page, which no nav link names, and "/zoom" is the Calendar link's other tab. */
export type AirPage = "/account" | "/account/notifications" | "/account/billing" | "/feed" | "/rooms" | "/messages" | "/directory" | "/calendar" | "/zoom" | "/members" | "/membership";

/** The canvas's member nav (Rooms and Directory for members and admins only); its last link, to the plans, is worded by her tier in AirShell. */
const NAV: { to: Exclude<AirPage, "/members" | "/membership" | "/zoom" | "/account/notifications" | "/account/billing">; label: string }[] = [
  { to: "/feed", label: "Feed" },
  { to: "/rooms", label: "Rooms" },
  { to: "/messages", label: "Messages" },
  { to: "/directory", label: "Directory" },
  { to: "/calendar", label: "Calendar" },
  { to: "/account", label: "My profile" },
];

/** The nav link a page marks: the pages that are part of another one's. */
const NAV_OF: Partial<Record<AirPage, AirPage>> = { "/zoom": "/calendar", "/account/billing": "/account" };

/**
 * `page` is where she is: the menu's sections are in-page anchors on /account itself and links back to it from every other
 * page (billing and notifications included). `declined` leaves out the cards /account doesn't show a declined account, and
 * `leads` and `billing` add her Business messages (`#leads`) and an admin's membership payments (`#billing`) while /account
 * draws them: all three choose links, never access. That an account holds the admin role is read here from the viewer, so
 * every page's menu names only what /account draws for it.
 * `waiting`: the page is still waiting for what its main will show (who is looking, its list), so the footer isn't drawn
 * yet: under a loading line it would be in view, and pushed down by whatever came (twc-app.css, `.air-unsettled`). Once
 * drawn it stays: a later wait (another month, another room) never takes it away again.
 */
export function AirShell({ page = "/account", admin, declined = false, leads = false, billing = false, waiting = false, name, avatar, catalogueNumber, children }: {
  page?: AirPage; admin: boolean; declined?: boolean; leads?: boolean; billing?: boolean; waiting?: boolean; name: string; avatar?: string; catalogueNumber: number | null; children: React.ReactNode;
}) {
  const { signOut, error } = useSignOut();
  const [settled, setSettled] = React.useState(!waiting);
  if (!waiting && !settled) setSettled(true);
  const active = useActiveSection();
  const header = React.useRef<HTMLElement>(null);
  const edge = React.useRef<HTMLSpanElement>(null);
  useStuckEdge(header, edge);
  useButtonSparkles();
  const viewer = useQuery(viewerQuery).data;
  const business = viewer?.business === true;
  // Private messages: the link is drawn only while they are on and hers to use (the viewer says so), and the unread count only once the
  // service has answered: a slow or failing service leaves no badge, never an error (messages.server.ts `unread`).
  const messages = viewer?.messages === true;
  const unread = useQuery({ ...messagesUnreadQuery, ...(messages ? {} : { enabled: false }) }).data ?? 0;
  // Her flag says only what is true: an approved member (who has a number) by her tier, an admin too (owner's request,
  // 2026-12-19; /admin is first in her menu); an admin with no membership is "Admin". Nothing otherwise.
  const tier = catalogueNumber !== null ? (business ? "Business" : viewer?.locked?.citywideDirectory ? "Guest" : "Member") : null;
  const flag = tier ?? (admin ? "Admin" : null);
  // She holds the admin role: with no membership, /account draws her the admin's cards.
  const adminRole = admin || viewer?.admin === true;
  // What her avatar wears. An account that holds the admin role says so on every page, solid beside her tier (owner's ask,
  // Notion: make it clear this is an admin and not a member). Which links the row draws is `flag`'s alone, so this only
  // words the avatar.
  const marks = [tier, adminRole ? "Admin" : null].filter((m): m is string => m !== null);
  const adminOnly = adminRole && catalogueNumber === null && viewer?.member !== true;
  // Where the links don't all fit the row slides: it opens with the page's own link in view.
  const nav = React.useRef<HTMLElement>(null);
  const links = `${page} ${flag} ${!!viewer}`;
  React.useEffect(() => {
    const here = nav.current?.querySelector("[aria-current='page']");
    if (here) showInRow(nav.current!, here);
  }, [links]);
  return (
    <div className={cn("app-ground air", waiting && !settled && "air-unsettled")}>
      <ConfirmHost />
      {/* Scrolled past, the header has stuck under the window's top: it gets its edge (UX audit ACC-17). */}
      <span ref={edge} aria-hidden className="air-top-edge" />
      <header ref={header} className="air-top">
        <Link to="/" aria-label="The Women’s Collective home" className={cn("air-brand", ring)}>
          <Img src={LOCKUP.src} width={LOCKUP.width} height={LOCKUP.height} alt="" />
        </Link>
        <div className="air-acts">
          <NotificationBell />
          <AccountMenu
            page={page} admin={admin} items={accountItems({ declined, adminOnly, leads, billing })} active={page === "/account" ? active : null} name={name} avatar={avatar} marks={marks}
            onSignOut={signOut}
          />
        </div>
        <nav ref={nav} aria-label="Members" className="air-nav" onFocus={(e) => { if (e.target.matches(":focus-visible")) showInRow(e.currentTarget, e.target); }}>
          {NAV.filter((l) => l.to === "/messages" ? messages : (l.to !== "/directory" && l.to !== "/rooms") || flag).map((l) => (
            // An admin's profile is on her one page, /admin.
            <NavLink key={l.to} to={admin && l.to === "/account" ? "/admin" : l.to} current={l.to === (NAV_OF[page] ?? page)}>
              {l.label}
              {l.to === "/messages" && unread > 0 && <><Count value={unread} size="sm" className="air-nav-count" /><span className="sr-only">, {unread} unread</span></>}
            </NavLink>
          ))}
          {/* Once her tier is known, so the word never changes under her. */}
          {(flag || adminRole) && viewer && <NavLink to="/membership" current={page === "/membership"}>{business || adminRole ? "Membership" : "Upgrade"}</NavLink>}
        </nav>
      </header>
      {error && <FormAlert className="mx-4 mb-3 lg:mx-10">{error}</FormAlert>}
      {children}
      <BackToTop header={header} />
      <StarDictionary />
      <AppFooter />
    </div>
  );
}

/** A section link from another page is "active" only on that very address (never, since /account itself uses anchors). */
const EXACT = { exact: true, includeHash: true } as const;

/** A moment's rest on her avatar before the menu opens, so a pointer passing by (to the bell, into the page) leaves it shut (UX audit NAV-04). */
export const MENU_HOVER_DELAY = 150;
/** How far the pointer may drift on her avatar and still count as resting there. */
export const MENU_REST_SLOP = 6;

/**
 * The rest is a rest, not a time since arrival: ui-sdk starts its open timer when the pointer enters the trigger and never
 * looks at it again, so a pointer crossing her avatar slowly would open the menu on its way past (UX audit NAV-04, the
 * production re-check). While the pointer is still travelling over it, this tells ui-sdk it has just arrived, which starts
 * that timer over; the menu opens MENU_HOVER_DELAY after the pointer stops. Touch has no hover and is left alone.
 */
function useRestingHover(open: boolean) {
  // Where the pointer last counted as still. `armed` until the menu opens, and again only once the pointer has left, so a
  // nudge after Escape or a click shuts it doesn't bring it back.
  const from = React.useRef<{ x: number; y: number } | null>(null);
  const armed = React.useRef(false);
  React.useEffect(() => { if (open) armed.current = false; }, [open]);
  return {
    onPointerEnter: (e: React.PointerEvent<HTMLElement>) => {
      armed.current = !open;
      from.current = { x: e.clientX, y: e.clientY };
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      if (!armed.current || e.pointerType === "touch") return;
      const at = from.current;
      if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) < MENU_REST_SLOP) return;
      from.current = { x: e.clientX, y: e.clientY };
      e.currentTarget.dispatchEvent(new PointerEvent("pointerenter", { pointerType: e.pointerType, pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY }));
    },
    onPointerLeave: () => { armed.current = false; from.current = null; },
  };
}

/**
 * Picking a section of /account from the menu while on it: the browser follows the anchor and scrolls, and the reader
 * lands on the section's heading (focused without a second scroll), as a fresh load of /account#… does. Once the menu
 * has shut, so nothing takes it back to her avatar or leaves it on the page's body.
 */
const landOn = (hash = "") => requestAnimationFrame(() => focusSectionHeading(document.getElementById(hash)));

/** The menu's list runs down: ↑ and ↓ move along it and wrap at its ends, Home and End go to its first and last (UX audit NAV-03). */
const moveDown = (e: React.KeyboardEvent<HTMLElement>) => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") moveAlong(e, true);
};

/**
 * Her avatar and flag open the account menu: on hover with a mouse (once it rests there), and on click or Enter for touch
 * and keyboard. The arrow keys move along it; Escape (back to her avatar), a click outside or picking an item closes it.
 */
function AccountMenu({ page, admin, items, active, name, avatar, marks, onSignOut }: {
  page: AirPage; admin: boolean; items: NavItem[]; active: string | null; name: string; avatar?: string; marks: string[]; onSignOut: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const close = () => setOpen(false);
  const resting = useRestingHover(open);
  return (
    <Popover open={open} onOpenChange={setOpen} openOnHover delay={MENU_HOVER_DELAY} closeDelay={120}>
    <div className="air-me" data-open={open || undefined}>
      {/* Named by her name and flags (the flags' words are drawn too). The initials on her avatar repeat her name for the eye:
          aria-hidden, and drawn by CSS rather than as text, so the button shows no words that its name leaves out (WCAG
          2.5.3, UX audit NAV-07: axe counts aria-hidden text that is on screen). */}
      <PopoverTrigger aria-label={`${name || "Your account"}${marks.map((m) => `, ${m}`).join("")}, account menu`} className={cn("air-me-btn", ring)} {...resting}>
        <Avatar name={name} src={avatar}>
          <i className="air-me-initials" data-initials={initials(name)} />
          <Img src={avatar} alt="" loading="lazy" />
        </Avatar>
        {marks.map((m) => <Flag key={m} aria-hidden look={m === "Admin" ? "solid" : "dashed"}>{m}</Flag>)}
      </PopoverTrigger>
      <PopoverPanel keepMounted className="air-menu">
      <nav aria-label="My account" onKeyDown={moveDown}>
        <ul>
          {/* First, as her flag may name her tier instead. UX only: /admin's guard and every admin server function check again. */}
          {admin && <li><Link to="/admin" onClick={close} className={menuRowClass()}><Icon name="shield-check" className="size-4" />Admin</Link></li>}
          {items.map((item) => (
            <li key={item.hash}>
              {page === "/account" ? (
                <a href={`#${item.hash}`} aria-current={item.hash === active ? "location" : undefined} onClick={() => { close(); landOn(item.hash); }} className={menuRowClass()}>
                  <Icon name={item.icon} className="size-4" />{item.label}
                </a>
              ) : (
                // Exact, hash and all: the router would otherwise call /account "active" on /account/billing and
                // /account/notifications and mark every section there aria-current (drawn as the current row).
                <Link to={admin ? "/admin" : "/account"} hash={admin ? ownHash(item.hash) : item.hash} activeOptions={EXACT} onClick={close} className={menuRowClass()}><Icon name={item.icon} className="size-4" />{item.label}</Link>
              )}
            </li>
          ))}
          <li><Link to="/account/notifications" aria-current={page === "/account/notifications" ? "page" : undefined} onClick={close} className={menuRowClass()}><Icon name="mail" className="size-4" />Notifications</Link></li>
          {/* eslint-disable-next-line no-restricted-syntax -- the account menu's own row, drawn by the library's menuRowClass */}
          <li><button type="button" onClick={() => { close(); onSignOut(); }} className={menuRowClass()}><Icon name="log-out" className="size-4" />Sign out</button></li>
        </ul>
      </nav>
      </PopoverPanel>
    </div>
    </Popover>
  );
}

/**
 * Marks the header `data-stuck` once the page has scrolled under it: `edge` is a pixel at the top of the page, and the
 * header sticks (above 1100px) as soon as that pixel leaves the window. The edge itself is a box-shadow, so nothing moves.
 */
function useStuckEdge(header: React.RefObject<HTMLElement | null>, edge: React.RefObject<HTMLElement | null>) {
  React.useEffect(() => {
    const top = header.current, mark = edge.current;
    if (!top || !mark || typeof IntersectionObserver === "undefined") return undefined;
    const watch = new IntersectionObserver(([e]) => { if (e) top.toggleAttribute("data-stuck", !e.isIntersecting); });
    watch.observe(mark);
    return () => watch.disconnect();
  }, [header, edge]);
}
