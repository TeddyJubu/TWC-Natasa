// What a signed-in page is until it has its data (UX audit GLB-01): the `_authenticated` layout's pendingComponent (and
// /directory's, for a request with a session cookie), so the server's HTML draws it (an `ssr: false` route's fallback)
// and the browser keeps it until the session is known.
// AirShell's frame as it first draws, before anyone is known: the ground, the lockup, the links every account has
// (Directory and Rooms wait for the viewer, as in AirShell), a blank bell and a blank avatar the size of hers, a loading
// line in <main>, and the footer. Nothing here reads the session: the server sends this same frame to everyone, signed
// in or not, so no name, portrait, flag or count can reach the HTML. An admin page gets only the ground and the line,
// since its sidebar frame is another shape.
// While the PIN is on, every link here is a plain anchor (and the footer bare), as on the pages the PIN leaves open: the
// frame shows before the session check, so a browser without the PIN (from /verified, say) must meet the gate on any
// link it follows, never a page the router draws past it.
// Kept light: a pendingComponent stays in the route tree every page loads, so this imports nothing AirShell brings in.
import { Link, useLocation, useMatches } from "@tanstack/react-router";
import { LOCKUP, cn } from "@/index";
import { Icon, Img, NavAnchor, NavLink } from "@/ui";
import { AppFooter, AppPage } from "@/app/layout/AppLayout";
import { ring } from "@/app/layout/app-classes";
import { previewOn } from "@/app/site-preview";
import { isNotFound } from "@/app/seo";

/** AirShell's links that need no viewer, in its order (member-frame.test.tsx holds them to AirShell's). */
export const FRAME_NAV = [
  { to: "/feed", label: "Feed" },
  { to: "/calendar", label: "Calendar" },
  { to: "/account", label: "My profile" },
] as const;

/** The link AirShell marks for this address: the pages that pass AirShell another page's name. */
const CURRENT: Record<string, string> = { "/zoom": "/calendar", "/my-articles": "/feed", "/account/billing": "/account" };

const isAdminPath = (pathname: string) => pathname === "/admin" || pathname.startsWith("/admin/");

/** What the frame says at an address no page answers: the server knows it (and answers 404) before any script runs. */
export const MISSING_LINE = "We couldn’t find that page.";

/**
 * The one line in <main>, drawn as the page's own loading lines are (`Loading`), but shown at once. Without JavaScript a
 * waiting line would wait for ever, so it is hidden (`.air-wait`, `@media (scripting: none)`) and the <noscript> line says
 * what is true: the page needs JavaScript. At a missing address the line is the 404's own words, true either way, and
 * stays (UX audit GLB-02, #345's review).
 */
function Waiting({ label, missing }: { label: string; missing: boolean }) {
  if (missing) return <p role="status" className="ui-loading">{MISSING_LINE}</p>;
  return (
    <>
      <p role="status" className="ui-loading air-wait">{label}</p>
      <noscript><p className="ui-loading">This page needs JavaScript. Turn it on, then reload.</p></noscript>
    </>
  );
}

/** `label` is the loading line: a page that waits on its own data after the session says what it waits for. */
export function MemberFrame({ label = "Loading…" }: { label?: string }) {
  const { pathname } = useLocation();
  // Not who is looking (nothing here reads the session): only whether any route answers this address.
  const missing = useMatches({ select: isNotFound });
  if (isAdminPath(pathname)) {
    return (
      <AppPage trail={false}>
        <div className="app-ground air min-h-screen">
          <main id="main" tabIndex={-1} className="air-sec border-t-0 outline-none"><Waiting label={label} missing={missing} /></main>
        </div>
      </AppPage>
    );
  }
  // A missing page is none of theirs: no link is marked (GLB-02's re-check).
  const current = missing ? null : CURRENT[pathname] ?? pathname;
  const plain = previewOn();
  const lockup = <Img src={LOCKUP.src} width={LOCKUP.width} height={LOCKUP.height} alt="" />;
  return (
    <AppPage trail={false}>
      {/* Waiting: its footer is drawn only without JavaScript, as the page it stands for draws it only once it has come. */}
      <div className="app-ground air air-unsettled">
        <header className="air-top">
          {plain ? (
            <a href="/" aria-label="The Women’s Collective home" className={cn("air-brand", ring)}>{lockup}</a>
          ) : (
            <Link to="/" aria-label="The Women’s Collective home" className={cn("air-brand", ring)}>{lockup}</Link>
          )}
          {/* The bell and her avatar's places, empty until the page knows her: after the lockup, as AirShell has them (NAV-05). */}
          <div aria-hidden className="air-acts">
            <span className="air-bell"><Icon name="bell" className="size-5" /></span>
            <span className="air-me-btn"><span className="ui-avatar ui-avatar--lg ui-avatar--stone" /></span>
          </div>
          <nav aria-label="Members" className="air-nav">
            {FRAME_NAV.map((l) => plain
              ? <NavAnchor key={l.to} href={l.to} aria-current={l.to === current ? "page" : undefined}>{l.label}</NavAnchor>
              : <NavLink key={l.to} to={l.to} current={l.to === current}>{l.label}</NavLink>)}
          </nav>
        </header>
        <main id="main" tabIndex={-1} className="outline-none">
          <section className="air-sec"><Waiting label={label} missing={missing} /></section>
        </main>
        <AppFooter bare />
      </div>
    </AppPage>
  );
}
