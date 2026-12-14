// The admin pages' shell on the canvas: the leader nav in a sidebar ruled off in ink (a drawer below lg), a page-head
// top bar over a hairline, and the page column.
// /account uses AirShell (a top bar and account menu, no sidebar). Public pages use AppNav/AppFooter. See DESIGN.md "Internal tools".
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTrigger } from "@ui-sdk/react/drawer";
import { LOCKUP, cn, initials } from "@/index";
import { Icon, type IconName } from "./icons";
import { useBelowLg } from "./narrow";
import { useMailOn, useWaitingCounts } from "@/features/admin/waiting";
import { EveBarButton } from "@/features/eve/EveLauncher";
import { ADMIN_AREAS, areaOf, sectionItem, type AdminSection, type ShellPage } from "./shell-nav";
import { ring, secondaryButton } from "./app-classes";
import { AppFooter } from "./AppLayout";
import { useSignOut } from "./sign-out";
import { useButtonSparkles } from "./sparkles";
import { ConfirmHost } from "./ConfirmHost";
import { NotificationBell } from "@/features/notifications/Bell";

/** The canvas's lockup (the three stars and the name), linking home; `small` in the menu bar, at the public header's phone size. */
function Brand({ className, small }: { className?: string; small?: boolean }) {
  return (
    <Link to="/" aria-label="The Women’s Collective home" className={cn("air-brand", !small && "self-start px-1.5", ring, className)}>
      <img src={LOCKUP.src} width={LOCKUP.width} height={LOCKUP.height} alt="" className={cn("w-auto", small ? "h-13" : "h-[61px]")} />
    </Link>
  );
}

/** Who is signed in: the head's link to her account, with her portrait (or initials) and name. */
export type Who = { name: string; avatar?: string };
/** Set by `AppShell` for the head: the menu bar draws her below lg, the `TopBar` from lg. */
const WhoContext = React.createContext<Who | undefined>(undefined);

/** Her bell and account link. `bare` (the menu bar) leaves her name to the link's label. */
function WhoLinks({ who, bare }: { who: Who; bare?: boolean }) {
  return (
    <>
      <NotificationBell className="shrink-0" />
      <Link to="/account" aria-label={`${who.name}, your account`} className={cn(
        "flex min-h-11 items-center rounded-full text-sm font-semibold text-ink underline-offset-4 hover:underline", bare ? "w-11 shrink-0 justify-center" : "min-w-0 gap-2.5", ring,
      )}>
        {who.avatar
          ? <span className="air-avatar"><img src={who.avatar} alt="" /></span>
          : <span aria-hidden className="air-avatar">{initials(who.name)}</span>}
        {!bare && <span className="truncate">{who.name}</span>}
      </Link>
    </>
  );
}

/** One sidebar row: a section's page, or Home/Forms; `badge` is how much waits on you there. */
function ShellLink({ section, to = "/admin", icon, label, current, badge, onNavigate }: {
  section?: AdminSection; to?: "/admin" | "/admin/forms"; icon: IconName; label: string; current: boolean; badge?: number; onNavigate?: () => void;
}) {
  const cls = cn(
    "relative flex min-h-11 w-full items-center gap-3 border-b border-air-line pr-2 pl-3.5 text-sm/[1.3] transition-colors duration-150 motion-reduce:transition-none",
    "before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:bg-ink before:opacity-0 before:transition-opacity motion-reduce:before:transition-none",
    current ? "font-semibold text-ink before:opacity-100" : "font-medium text-app-muted hover:bg-air-sky hover:text-ink", ring,
  );
  const body = (
    <>
      <Icon name={icon} className={cn("size-4.5", !current && "opacity-75")} />
      <span className="flex-1">{label}</span>
      {!!badge && <><span aria-hidden className="min-w-6 rounded-full bg-app-pending px-1.5 text-center text-xs/5 font-semibold text-ink tabular-nums shadow-[inset_0_0_0_1px_var(--color-ink)]">{badge}</span><span className="sr-only">, {badge} waiting</span></>}
    </>
  );
  const here = current ? "page" as const : undefined;
  return section
    ? <Link to="/admin/$section" params={{ section }} aria-current={here} className={cls} onClick={onNavigate}>{body}</Link>
    : <Link to={to} aria-current={here} className={cls} onClick={onNavigate}>{body}</Link>;
}

/** Home, the four areas, then Admin activity and Sign out; the same markup fills the sidebar and the drawer. */
function ShellNav({ page, onSignOut, onNavigate }: { page: ShellPage; onSignOut: () => void; onNavigate?: () => void }) {
  const counts = useWaitingCounts();
  const here = areaOf(page);
  return (
    <>
      <nav aria-label="Main" className="mt-4">
        <ul className="flex flex-col border-t border-ink">
          <li><ShellLink icon="house" label="Home" current={page === "/admin"} onNavigate={onNavigate} /></li>
          {ADMIN_AREAS.map((a) => (
            <li key={a.label}>
              <ShellLink section={a.forms ? undefined : a.sections[0]} to={a.forms ? "/admin/forms" : undefined} icon={a.icon} label={a.label} current={a === here}
                badge={a.sections.reduce((n, s) => n + (counts[s] ?? 0), 0)} onNavigate={onNavigate} />
            </li>
          ))}
        </ul>
      </nav>
      <div className="mt-auto flex flex-col gap-3 pt-6">
        <ul className="border-t border-ink"><li>
        <ShellLink section="activity" icon={sectionItem("activity").icon} label={sectionItem("activity").label} current={page === "/admin/activity"} onNavigate={onNavigate} />
        </li></ul>
        <button type="button" onClick={onSignOut} className={cn(secondaryButton, "w-full")}>
          <Icon name="log-out" className="size-4.5" />Sign out
        </button>
      </div>
    </>
  );
}

/**
 * While a sticky bar shows (the menu bar below lg, the TopBar from lg), the page keeps its height clear
 * (`--twc-header-h`, which the page's scroll-padding reads, twc.css), so a field focused with Tab, a link to a section
 * and scrollIntoView stop below it instead of under it. A hidden or unstuck bar clears only the height it set itself.
 */
function useKeptClear(ref: React.RefObject<HTMLElement | null>) {
  React.useEffect(() => {
    const el = ref.current, root = document.documentElement;
    if (!el || typeof ResizeObserver === "undefined") return;
    let mine = "";
    const drop = () => {
      if (mine && root.style.getPropertyValue("--twc-header-h") === mine) root.style.removeProperty("--twc-header-h");
      mine = "";
    };
    const measure = () => {
      const height = Math.ceil(el.getBoundingClientRect().height);
      if (height > 0 && getComputedStyle(el).position === "sticky") root.style.setProperty("--twc-header-h", (mine = `${height}px`));
      else drop();
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => { watch.disconnect(); drop(); };
  }, [ref]);
}

/**
 * Below lg: the brand, then Eve, her bell, her account and a menu button opening the nav in a modal left drawer (focus
 * trapped, Escape closes). Everything that stays at hand while a page scrolls is here, so nothing floats over the page.
 */
function MobileBar(props: { page: ShellPage; onSignOut: () => void }) {
  const [open, setOpen] = React.useState(false);
  const who = React.useContext(WhoContext);
  const belowLg = useBelowLg();
  const bar = React.useRef<HTMLElement>(null);
  useKeptClear(bar);
  return (
    <header ref={bar} className="air-panel sticky top-0 z-20 flex items-center border-b border-ink px-5 py-2.5 min-[360px]:gap-1 lg:hidden">
      <Brand small className="mr-auto" />
      <EveBarButton />
      {who && belowLg && <WhoLinks who={who} bare />}
      <Drawer side="left" open={open} onOpenChange={setOpen}>
        <DrawerTrigger aria-label="Open menu" className={cn("air-icon-btn shrink-0 text-ink", ring)}>
          <Icon name="menu" className="size-5" />
        </DrawerTrigger>
        <DrawerBackdrop className="fixed inset-0 bg-black/40" />
        <DrawerContent aria-label="Menu" className="h-dvh w-[min(20rem,85vw)] overflow-y-auto bg-app text-ink shadow-[1.5px_0_0_var(--color-ink)]">
          <div className="flex min-h-full flex-col gap-3 px-5 pt-2.5 pb-6">
            <div className="flex items-center justify-between gap-2">
              <Brand small />
              <DrawerClose aria-label="Close menu" className={cn("air-icon-btn shrink-0 text-ink", ring)}>
                <Icon name="x" className="size-5" />
              </DrawerClose>
            </div>
            <ShellNav {...props} onNavigate={() => setOpen(false)} />
          </div>
        </DrawerContent>
      </Drawer>
    </header>
  );
}

/**
 * Sidebar + page column for an internal page, on the white ground (Archivo throughout: `app-ground` points the
 * script face at it). `children` is the page's one `<main id="main" tabIndex={-1}>`, starting with its
 * `TopBar`; `who` is the signed-in admin for the head. Sign out lives here; a failed sign-out shows above the page.
 */
export function AppShell({ page, who, children }: { page: ShellPage; who?: Who; children: React.ReactNode }) {
  const { signOut, error } = useSignOut();
  useButtonSparkles();
  // Cards land below the sticky bar when a sidebar link jumps to them: the menu bar on phones, the TopBar from lg.
  return (
    <WhoContext.Provider value={who}>
      <div className="app-ground air text-ink [&_.air-card]:scroll-mt-22 lg:[&_.air-card]:scroll-mt-28">
        <ConfirmHost />
        <div className="min-h-screen lg:flex">
          <MobileBar page={page} onSignOut={signOut} />
          <aside className="air-panel sticky top-0 hidden h-dvh w-64 shrink-0 flex-col gap-1 overflow-y-auto border-r border-ink px-5 pt-6 pb-6 lg:flex">
            <Brand />
            <ShellNav page={page} onSignOut={signOut} />
          </aside>
          <div className="air-eve-clear min-w-0 flex-1">
            {error && <p role="alert" className="mx-5 mt-4 px-4 py-3 text-sm text-danger shadow-[inset_0_0_0_1.5px_currentColor] sm:mx-8">{error}</p>}
            {children}
          </div>
        </div>
        {/* From lg, room under the last line for the floating Eve button */}
        <div className="bg-sb-paper lg:pb-16"><AppFooter /></div>
      </div>
    </WhoContext.Provider>
  );
}

/**
 * The page head atop the column (canvas .phd: a giant serif title over a hairline ink rule). From lg it sticks, the
 * title on one line with who is signed in at its end; below lg the menu bar sticks and has her, so the head is the title
 * alone, as many lines as it needs. `heading` makes the title the page's h1 (pages whose body has no other h1). `wide`
 * spans the whole column, over a page whose body does (Mail).
 */
export function TopBar({ title, heading, wide }: { title: string; heading?: boolean; wide?: boolean }) {
  const who = React.useContext(WhoContext);
  const belowLg = useBelowLg();
  const Title = heading ? "h1" : "p";
  const bar = React.useRef<HTMLDivElement>(null);
  useKeptClear(bar);
  return (
    <div ref={bar} className={cn("air-panel z-20 flex flex-wrap items-end justify-between gap-x-5 gap-y-3 border-b border-ink px-5 py-4 sm:px-8 lg:sticky lg:top-0 lg:pt-12", !wide && "lg:max-w-250")}>
      {/* On one line the box clips at its edge: room under the baseline keeps a p or g whole. */}
      <Title className="air-title min-w-0 wrap-anywhere text-balance text-ink lg:-mb-[0.2em] lg:truncate lg:pb-[0.2em]">{title}</Title>
      {who && !belowLg && <div className="mb-1 flex min-w-0 items-center gap-2"><WhoLinks who={who} /></div>}
    </div>
  );
}

/**
 * An area's pages as tabs under the top bar. Links, so each keeps its own address; none for a one-page area. Below lg
 * they are one row that scrolls sideways (`air-tabs`), opening with the current one in view.
 */
export function AreaTabs({ page }: { page: ShellPage }) {
  const row = React.useRef<HTMLElement>(null);
  const area = areaOf(page);
  // Mail's tab exists only while admin Mail (Gmail) is set up; without it the Inbox area has one page and no tabs.
  const mailOn = useMailOn();
  const sections = area?.sections.filter((s) => s !== "mail" || mailOn) ?? [];
  React.useLayoutEffect(() => {
    const el = row.current, here = el?.querySelector('[aria-current="page"]');
    if (!el || !here) return;
    const tab = here.getBoundingClientRect(), box = el.getBoundingClientRect();
    el.scrollLeft += tab.left + tab.width / 2 - (box.left + box.width / 2);
  }, [page, sections.length]);
  if (!area || sections.length + (area.forms ? 1 : 0) < 2) return null;
  const cls = (current: boolean) => cn(
    "inline-flex min-h-11 min-w-11 items-center justify-center border-b-2 px-0.5 text-sm transition-colors duration-150 motion-reduce:transition-none", ring,
    current ? "border-ink font-semibold text-ink" : "border-transparent font-medium text-app-muted hover:text-ink",
  );
  return (
    <div className="border-b border-air-line">
      <nav ref={row} aria-label={`${area.label} pages`} className="air-tabs">
        {area.forms && <Link to="/admin/forms" aria-current={page === "/admin/forms" ? "page" : undefined} className={cls(page === "/admin/forms")}>Forms</Link>}
        {sections.map((s) => (
          <Link key={s} to="/admin/$section" params={{ section: s }} aria-current={page === `/admin/${s}` ? "page" : undefined} className={cls(page === `/admin/${s}`)}>
            {sectionItem(s).label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
