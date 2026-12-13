// The live site's page chrome (the scrapbook kit: src/app/twc.css). Showcase pages use `@/showcase/Shell`
// instead; nothing here may import from it.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ImageTrail, LOCKUP, cn, constellationLogoSources, constellationLogoSrcSet } from "@/index";
import { viewerQuery } from "@/features/members/queries";
import { previewOn } from "@/app/site-preview";
import { INSTAGRAM } from "@/app/social";
import { JOIN_CLASS, JoinButton } from "./twc";

/**
 * Live page wrapper. Its first child is a "Skip to content" link to `#main`: every page puts its content
 * between the nav and the footer in one `<main id="main" tabIndex={-1} className="outline-none">`.
 * It also hosts the glitter cursor trail (client-only, fine pointers, no reduced motion), except on the internal
 * pages, which pass `trail={false}`.
 */
export function AppPage({ children, className, trail = true }: { children: React.ReactNode; className?: string; trail?: boolean }) {
  return (
    <div className={cn("twc-page min-h-screen overflow-x-clip", className)}>
      <a
        href="#main"
        className="sr-only z-50 rounded-full bg-sb-ink px-5 py-3 text-sb-paper focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:outline-none focus:ring-2 focus:ring-sb-blue-ink focus:ring-offset-2"
      >
        Skip to content
      </a>
      {children}
      {trail && <ImageTrail />}
    </div>
  );
}

/** `wide`: shown only on wider screens; on a phone the link is still in the footer, so the header stays short.
 *  `members`: shown only to approved members and admins. */
export type SiteLink = { label: string; to: "/constellations" | "/directory" | "/events" | "/leadership" | "/membership" | "/partnerships" | "/about" | "/faq" | "/fellowship" | "/contact"; wide?: boolean; members?: boolean };

// The canvas's visitor nav, in its order, but Directory is for members and admins (owner's decision, 2026-12-01). Hiding
// the link is only words: the server decides who reads a member.
const NAV: SiteLink[] = [
  { label: "Constellations", to: "/constellations" },
  { label: "Directory", to: "/directory", members: true },
  { label: "Events", to: "/events" },
  { label: "Leadership", to: "/leadership", wide: true },
  { label: "Membership", to: "/membership" },
  { label: "Partner", to: "/partnerships", wide: true },
];

/** The boxed club lockup (stars over the name), drawn as an image; its text is the link's. Past the page's first section
 *  the compact header shows only the three-star mark instead (CSS swaps them; both stay in the HTML). */
function Lockup() {
  return (
    <>
      <img src={LOCKUP.src} width={LOCKUP.width} height={LOCKUP.height} alt="" className="twc-header__lockup" />
      <img
        src={constellationLogoSources.ink}
        srcSet={constellationLogoSrcSet(constellationLogoSources.ink)}
        sizes="40px"
        width={168}
        height={240}
        alt=""
        className="twc-header__mark"
      />
    </>
  );
}

/**
 * `true` once the page's first section (the hero, `#main`'s first child) has scrolled up under the header, so the sticky
 * header can shrink (`.twc-header--compact`, on every width). The compact header keeps its full height in the flow
 * (twc.css adds the difference as margin, at once), so the switch never moves the page; the threshold is always the
 * full header's height (re-read after a resize), so it can't flicker. A header with no height (as in jsdom) stays full.
 */
function useCompactHeader(ref: React.RefObject<HTMLElement | null>) {
  const [compact, setCompact] = React.useState(false);
  React.useEffect(() => {
    const header = ref.current;
    if (!header) return;
    const COMPACT = "twc-header--compact";
    let frame = 0;
    let remeasure = true;
    let full = 0; // the full header's height: measured at the start and after a resize, never while scrolling
    // Measure the full header even while it is compact: drop the class for one synchronous layout (nothing paints in
    // between) and put it back, so a width change (a phone's taller header, then a desktop's) is always re-read.
    const measureFull = () => {
      const was = header.classList.contains(COMPACT);
      if (was) header.classList.remove(COMPACT);
      full = header.getBoundingClientRect().height;
      if (was) header.classList.add(COMPACT);
    };
    const check = () => {
      frame = 0;
      if (remeasure || !full) { measureFull(); remeasure = false; }
      if (!full) return;
      const hero = document.querySelector("#main > *");
      const edge = hero ? hero.getBoundingClientRect().bottom : full * 3 - window.scrollY;
      setCompact(edge <= full);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(check); };
    const onResize = () => { remeasure = true; schedule(); };
    check();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", onResize);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [ref]);
  return compact;
}

/** The site header, the canvas's `.twc-header` (Programme): the club lockup, then Constellations · Directory (members and
 *  admins only) · Events · Leadership · Membership · Partner in Instrument Serif, Log in and the small ink Join pill. Sticky
 *  on every width (owner's decision, 2026-12-13); once the page's first section has scrolled under it, it shrinks: the
 *  three-star mark instead of the lockup, and above 1100px smaller links and pill (owner's request, 2026-11-30). At 1100px
 *  and below it is one row whose links scroll sideways (no menu button). */
export function AppNav({ bare = false }: { bare?: boolean }) {
  // `bare` marks a page the PIN leaves open (a form, sign-in). While the PIN is on it gets the same nav, but its links load
  // from the server, so the PIN gate answers every page behind it (a router Link would draw the unpublished page in the
  // browser); once SITE_PIN is unset it is the router's nav like any page's (previewOn, read at run time).
  return <SiteNav plain={bare && previewOn()} />;
}

const noSubscribe = () => () => {};

function SiteNav({ plain }: { plain: boolean }) {
  // Known only in the browser: the server's HTML and first paint are the signed-out nav, so hydration always matches,
  // even on a page whose loader already put the viewer in the server's query cache (an event page, SYE-95).
  const hydrated = React.useSyncExternalStore(noSubscribe, () => true, () => false);
  // A plain nav never asks who is looking (the PIN may leave that function shut); it uses an answer already in hand.
  const query = useQuery({ ...viewerQuery, staleTime: 60_000, enabled: !plain }).data;
  const viewer = hydrated ? query : undefined;
  const signedIn = viewer?.signedIn === true;
  const member = viewer?.member === true || viewer?.admin === true;
  const ref = React.useRef<HTMLElement>(null);
  const compact = useCompactHeader(ref);
  return (
    <header ref={ref} className={cn("twc-header", compact && "twc-header--compact")}>
      {plain
        ? <a href="/" className="twc-logo" aria-label="The Women’s Collective home"><Lockup /></a>
        : <Link to="/" activeOptions={{ exact: true }} className="twc-logo" aria-label="The Women’s Collective home"><Lockup /></Link>}
      <nav aria-label="Main" className="twc-nav">
        {NAV.filter((l) => !l.members || member).map((l) => {
          const className = l.wide ? "twc-nav__wide" : undefined;
          return plain ? <a key={l.to} href={l.to} className={className}>{l.label}</a> : <Link key={l.to} to={l.to} className={className}>{l.label}</Link>;
        })}
        {signedIn
          ? (plain ? <a href="/account" className={cn(JOIN_CLASS, "twc-btn--sm")}>Account</a> : <Link to="/account" className={cn(JOIN_CLASS, "twc-btn--sm")}>Account</Link>)
          : <>{plain ? <a href="/auth">Log in</a> : <Link to="/auth">Log in</Link>}<JoinButton className="twc-btn--sm">Join the Collective</JoinButton></>}
      </nav>
    </header>
  );
}

// The canvas's "The Collective" column, plus the pages the canvas doesn't draw (About, FAQ, Fellowship, Contact).
const FOOTER: SiteLink[] = [
  { label: "Membership", to: "/membership" },
  { label: "Events", to: "/events" },
  { label: "Leadership", to: "/leadership" },
  { label: "Partner with us", to: "/partnerships" },
  { label: "About", to: "/about" },
  { label: "FAQ", to: "/faq" },
  { label: "Fellowship", to: "/fellowship" },
  { label: "Contact", to: "/contact" },
];

/** Site footer, the canvas's `.twc-footer`: a giant "find your people." over four Plex Mono columns (the serif wordmark
 *  with the club's Instagram accounts under it, opening in a new tab, the five constellations, the Collective's pages, the small print). No legal links until the pages exist again
 *  (docs/LEGAL-PAGES-REQUIRED.md). The same on every page (owner's request, 2026-11-30); on a `bare` one, which needs no
 *  PIN, its links load from the server while the PIN is on: a router Link would draw the unpublished site in the
 *  browser, past the PIN. Once SITE_PIN is unset they are router Links like any page's. */
export function AppFooter({ bare = false }: { bare?: boolean }) {
  const plain = bare && previewOn();
  const link = (to: SiteLink["to"], label: string) => (plain ? <a key={to} href={to}>{label}</a> : <Link key={to} to={to}>{label}</Link>);
  return (
    <footer className="twc-footer">
      <p className="twc-footer__big">find your people.</p>
      <div className="twc-footer__cols">
        <div>
          <p className="twc-footer__wm">The Women’s <i>Collective</i></p>
          <p className="mt-2">A local-first network of women in business, one neighborhood at a time.</p>
          <p className="mt-2">Instagram</p>
          <nav aria-label="Instagram">
            {INSTAGRAM.map((ig) => <a key={ig.href} href={ig.href} target="_blank" rel="noopener noreferrer" aria-label={`Instagram: ${ig.label}`}>{ig.label}</a>)}
          </nav>
        </div>
        <div>
          <p>Constellations</p>
          <p>{link("/constellations", "North Brooklyn · Western Queens · Brownstone Brooklyn · Uptown Manhattan · Downtown Manhattan")}</p>
        </div>
        <div>
          <p>The Collective</p>
          <nav aria-label="Footer">{FOOTER.map((l) => link(l.to, l.label))}</nav>
          <p className="mt-2"><a href="mailto:info@thewomenscollective.club">info@thewomenscollective.club</a></p>
        </div>
        <div>
          <p>Small print</p>
          {/* Owner's request, 2026-11-27 */}
          <p className="mt-2">Member headshots are the property of The Women’s Collective and may not be copied or used on any other platform without our written permission.</p>
          <p className="mt-2"><a href="/google-data">Google data in admin Mail</a></p>
        </div>
      </div>
    </footer>
  );
}
