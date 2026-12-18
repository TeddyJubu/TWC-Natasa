// The live site's page chrome (the scrapbook kit: src/app/twc.css). Showcase pages use `@/showcase/Shell`
// instead; nothing here may import from it.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ImageTrail, LOCKUP, cn, constellationLogoSources, constellationLogoSrcSet } from "@/index";
import { viewerQuery } from "@/features/members/queries";
import { previewOn } from "@/app/site-preview";
import { CONSTELLATIONS } from "@/app/canvas/constellations";
import { INSTAGRAM } from "@/app/social";
import { ButtonAnchor, ButtonLink, Icon, Img, NavAnchor, NavLink, SkipLink } from "@/ui";
import { JoinButton } from "./twc";

/**
 * Live page wrapper. Its first child is a "Skip to content" link to `#main`: every page puts its content
 * between the nav and the footer in one `<main id="main" tabIndex={-1} className="outline-none">`.
 * It also hosts the glitter cursor trail (client-only, fine pointers, no reduced motion), except on the internal
 * pages, which pass `trail={false}`.
 */
export function AppPage({ children, className, trail = true }: { children: React.ReactNode; className?: string; trail?: boolean }) {
  // Round a member frame (the one ending with the site footer, twc-app.css) the frame alone is the window's height: its
  // 100dvh is the visible window, where 100vh can be the taller one behind a phone's browser bars, under the footer.
  return (
    <div className={cn("twc-page min-h-screen overflow-x-clip has-[>.air>.twc-footer]:min-h-0", className)}>
      <SkipLink />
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
      <Img src={LOCKUP.src} width={LOCKUP.width} height={LOCKUP.height} alt="" className="twc-header__lockup" />
      <Img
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
 * `true` once the page's first section (the hero, `#main`'s first child with any height) has scrolled up under the
 * header, so the sticky header can shrink (`.twc-header--compact`, on every width). The compact header keeps its full height in the flow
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
      // The first one drawn: an empty live region before it (the home page's deleted-account notice) is no section.
      const hero = [...document.querySelectorAll("#main > *")].find((el) => el.getBoundingClientRect().height > 0);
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

/** The widest the link row's edge fade gets (`.twc-nav` in twc.css). */
const NAV_FADE = 44;

/** Scrolls the link row until `link` is in view, clear of the fades; the last one (the pill) by going to the row's end. The member header's row (AirShell) is the same one. */
export function showInRow(nav: HTMLElement, link: Element) {
  if (nav.scrollWidth <= nav.clientWidth) return;
  const a = link.getBoundingClientRect(), row = nav.getBoundingClientRect();
  if (!a.width) return; // a link left to the footer on a phone
  if (link === nav.lastElementChild) nav.scrollLeft = nav.scrollWidth;
  else if (a.left < row.left + (nav.scrollLeft > 0 ? NAV_FADE : 0) || a.right > row.right - NAV_FADE) nav.scrollLeft += a.left + a.width / 2 - (row.left + row.width / 2);
}

/** Where the link row scrolls (1100px and below), it opens with the current page's link in view, clear of the fades. The
 *  Join and Account pills are left out: nothing marks them as the current page. `links` re-runs it when the links change. */
function useCurrentLinkInView(ref: React.RefObject<HTMLElement | null>, links: string) {
  React.useEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    const here = window.location.pathname;
    const link = [...nav.querySelectorAll<HTMLAnchorElement>("a:not(.twc-btn)")].find((a) => here === a.pathname || here.startsWith(`${a.pathname}/`));
    if (link) showInRow(nav, link);
  }, [ref, links]);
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
  // Once it has shrunk, growing back is a change to show; the header a page opens with is simply there (twc.css).
  const [moved, setMoved] = React.useState(false);
  if (compact && !moved) setMoved(true);
  const nav = React.useRef<HTMLElement>(null);
  useCurrentLinkInView(nav, `${member} ${signedIn}`);
  return (
    <header ref={ref} className={cn("twc-header", compact && "twc-header--compact", moved && "twc-header--moved")}>
      {plain
        ? <a href="/" className="twc-logo" aria-label="The Women’s Collective home"><Lockup /></a>
        : <Link to="/" activeOptions={{ exact: true }} className="twc-logo" aria-label="The Women’s Collective home"><Lockup /></Link>}
      {/* Tab leaves a link that is partly in view where it is, so the row brings it out from under the fade itself. */}
      <nav ref={nav} aria-label="Main" className="twc-nav" onFocus={(e) => { if (e.target.matches(":focus-visible")) showInRow(e.currentTarget, e.target); }}>
        {NAV.filter((l) => !l.members || member).map((l) => {
          const className = l.wide ? "twc-nav__wide" : undefined;
          return plain ? <NavAnchor key={l.to} href={l.to} className={className}>{l.label}</NavAnchor> : <NavLink key={l.to} to={l.to} className={className}>{l.label}</NavLink>;
        })}
        {signedIn
          ? (plain ? <ButtonAnchor href="/account" size="caps">Account</ButtonAnchor> : <ButtonLink to="/account" size="caps">Account</ButtonLink>)
          : <>{plain ? <NavAnchor href="/auth">Log in</NavAnchor> : <NavLink to="/auth">Log in</NavLink>}<JoinButton size="caps" arrow={false}>Join the Collective</JoinButton></>}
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
 *  with the club's Instagram accounts under it, each with the Instagram logo and opening in a new tab, the five constellations by their full names, the Collective's pages, the small print). No legal links until the pages exist again
 *  (docs/LEGAL-PAGES-REQUIRED.md). On a phone the columns become one aligned two-column list (twc.css).
 *  The same on every page (owner's request, 2026-11-30); on a `bare` one, which needs no
 *  PIN, its links load from the server while the PIN is on: a router Link would draw the unpublished site in the
 *  browser, past the PIN. Once SITE_PIN is unset they are router Links like any page's. */
export function AppFooter({ bare = false }: { bare?: boolean }) {
  const plain = bare && previewOn();
  const link = (to: SiteLink["to"], label: React.ReactNode) => (plain ? <a key={to} href={to}>{label}</a> : <Link key={to} to={to}>{label}</Link>);
  return (
    <footer className="twc-footer">
      <p className="twc-footer__big">find your people.</p>
      <div className="twc-footer__cols">
        <div>
          <div>
            <p className="twc-footer__wm">The Women’s <i>Collective</i></p>
            <p className="mt-2">A local-first network of women in business, one neighborhood at a time.</p>
          </div>
          <div className="twc-footer__ig sm:mt-2">
            <p className="twc-footer__label">Instagram</p>
            <nav aria-label="Instagram">
              {INSTAGRAM.map((ig) => <a key={ig.href} href={ig.href} target="_blank" rel="noopener noreferrer" aria-label={`Instagram: ${ig.label}`}><Icon name="instagram" />{ig.label}</a>)}
            </nav>
          </div>
        </div>
        <div className="twc-footer__cons">
          <p className="twc-footer__label">Constellations</p>
          <p>{link("/constellations", CONSTELLATIONS.map(({ full }, i) => (
            <React.Fragment key={full}>{i > 0 && " "}<span>{full}{i < CONSTELLATIONS.length - 1 && <span className="twc-footer__dot"> ·</span>}</span></React.Fragment>
          )))}</p>
        </div>
        <div>
          <p className="twc-footer__label">The Collective</p>
          <nav aria-label="Footer">{FOOTER.map((l) => link(l.to, l.label))}</nav>
          <p className="sm:mt-2"><a href="mailto:info@thewomenscollective.club">info@thewomenscollective.club</a></p>
        </div>
        <div>
          <p className="twc-footer__label">Small print</p>
          {/* Owner's request, 2026-11-27 */}
          <p className="mt-2">Member headshots are the property of The Women’s Collective and may not be copied or used on any other platform without our written permission.</p>
          {/* Named for a member, not the admin tool (owner's decision, 2026-12-16, UX audit GLB-03); the page keeps its own title. */}
          <p className="sm:mt-2"><a href="/google-data">How we use Google data</a></p>
        </div>
      </div>
    </footer>
  );
}
