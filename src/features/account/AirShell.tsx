// The members' frame for /feed, /directory, /calendar, /zoom and /account (DESIGN.md "Member pages"): the canvas's member
// header — the lockup on the left; Feed, Directory, Calendar and My profile on the right, then her round avatar and
// her flag (Member, or Admin) opening the account menu (on a phone these sit beside the lockup, over the links) — the
// page, and the canvas footer. The admin pages keep AppShell's sidebar.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { LOCKUP, cn, initials } from "@/index";
import { menuRowClass, Popover, PopoverPanel, PopoverTrigger } from "@/ui";
import { AppFooter } from "@/app/layout/AppLayout";
import { accountItems, useActiveSection } from "@/app/layout/shell-nav";
import { ring } from "@/app/layout/app-classes";
import { Icon } from "@/app/layout/icons";
import { useSignOut } from "@/app/layout/sign-out";
import { useButtonSparkles } from "@/app/layout/sparkles";
import { ConfirmHost } from "@/app/layout/ConfirmHost";
import { NotificationBell } from "@/features/notifications/Bell";

/** The signed-in pages on this frame. */
/** Where she is; "/members" is a member's profile page, which no nav link names, and "/zoom" is the Calendar link's other tab. */
export type AirPage = "/account" | "/account/notifications" | "/feed" | "/directory" | "/calendar" | "/zoom" | "/members";

/** The canvas's member nav (Directory for members and admins only). Rooms and Upgrade are left out: there is no chat and no paid tier behind them. */
const NAV: { to: Exclude<AirPage, "/members" | "/zoom" | "/account/notifications">; label: string }[] = [
  { to: "/feed", label: "Feed" },
  { to: "/directory", label: "Directory" },
  { to: "/calendar", label: "Calendar" },
  { to: "/account", label: "My profile" },
];

/**
 * `page` is where she is: the menu's sections are in-page anchors on /account and links back to it elsewhere.
 * `declined` leaves out the cards /account doesn't show a declined account (it chooses links, never access).
 */
export function AirShell({ page = "/account", admin, declined = false, name, avatar, catalogueNumber, children }: {
  page?: AirPage; admin: boolean; declined?: boolean; name: string; avatar?: string; catalogueNumber: number | null; children: React.ReactNode;
}) {
  const { signOut, error } = useSignOut();
  const active = useActiveSection("/account");
  useButtonSparkles();
  // Her flag says only what is true: an admin, or an approved member (who has a number). Nothing otherwise.
  const flag = admin ? "Admin" : catalogueNumber !== null ? "Member" : null;
  return (
    <div className="app-ground air min-h-screen">
      <ConfirmHost />
      <header className="air-top">
        <Link to="/" aria-label="The Women’s Collective home" className={cn("air-brand", ring)}>
          <img src={LOCKUP.src} width={LOCKUP.width} height={LOCKUP.height} alt="" />
        </Link>
        <nav aria-label="Members" className="air-nav">
          {NAV.filter((l) => l.to !== "/directory" || flag).map((l) => (
            <Link key={l.to} to={l.to} aria-current={l.to === (page === "/zoom" ? "/calendar" : page) ? "page" : undefined} className={ring}>{l.label}</Link>
          ))}
        </nav>
        <div className="air-acts">
          <NotificationBell />
          <AccountMenu
            page={page} admin={admin} declined={declined} active={page === "/account" ? active : null} name={name} avatar={avatar} flag={flag}
            onSignOut={signOut}
          />
        </div>
      </header>
      {error && <p role="alert" className="mx-4 mb-3 px-4 py-3 text-sm text-danger shadow-[inset_0_0_0_1.5px_currentColor] lg:mx-10">{error}</p>}
      {children}
      <AppFooter />
    </div>
  );
}

/**
 * Her avatar and flag open the account menu: on hover with a mouse, and on click or Enter for touch and keyboard.
 * Escape, a click outside or picking an item closes it.
 */
function AccountMenu({ page, admin, declined, active, name, avatar, flag, onSignOut }: {
  page: AirPage; admin: boolean; declined: boolean; active: string | null; name: string; avatar?: string; flag: string | null; onSignOut: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const close = () => setOpen(false);
  return (
    <Popover open={open} onOpenChange={setOpen} openOnHover delay={0} closeDelay={120}>
    <div className="air-me" data-open={open || undefined}>
      <PopoverTrigger aria-label={`${name || "Your account"}${flag ? `, ${flag}` : ""}, account menu`} className={cn("air-me-btn", ring)}>
        <span className="air-avatar" aria-hidden>{avatar ? <img src={avatar} alt="" /> : initials(name)}</span>
        {flag && <span aria-hidden className="twc-flag">{flag}</span>}
      </PopoverTrigger>
      <PopoverPanel keepMounted className="air-menu">
      <nav aria-label="My account">
        <ul>
          {accountItems(declined).map((item) => (
            <li key={item.hash}>
              {page === "/account" ? (
                <a href={`#${item.hash}`} aria-current={item.hash === active ? "location" : undefined} onClick={close} className={menuRowClass()}>
                  <Icon name={item.icon} className="size-4" />{item.label}
                </a>
              ) : (
                <Link to="/account" hash={item.hash} onClick={close} className={menuRowClass()}><Icon name={item.icon} className="size-4" />{item.label}</Link>
              )}
            </li>
          ))}
          <li><Link to="/account/notifications" aria-current={page === "/account/notifications" ? "page" : undefined} onClick={close} className={menuRowClass()}><Icon name="mail" className="size-4" />Notifications</Link></li>
          {/* UX only: /admin's guard and every admin server function check again. */}
          {admin && <li><Link to="/admin" onClick={close} className={menuRowClass()}><Icon name="shield-check" className="size-4" />Admin</Link></li>}
          <li><button type="button" onClick={() => { close(); onSignOut(); }} className={menuRowClass()}><Icon name="log-out" className="size-4" />Sign out</button></li>
        </ul>
      </nav>
      </PopoverPanel>
    </div>
    </Popover>
  );
}
