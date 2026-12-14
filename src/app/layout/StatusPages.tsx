// The live site's 404 and error pages, wired as the router defaults in `src/router.tsx`.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { ConstellationLogo } from "@/index";
import { isPinOpen } from "@/server/pin-open";
import { AppFooter, AppNav, AppPage } from "./AppLayout";
import { signInNext } from "@/app/same-site-path";
import { previewOn } from "@/app/site-preview";
import { viewerQuery } from "@/features/members/queries";
import { Icon } from "./twc";

const QUICK = [
  { label: "Events", to: "/events" },
  { label: "Join", to: "/join" },
  { label: "Log in", to: "/account" },
] as const;
const SIGNED_IN = [
  { label: "Events", to: "/events" },
  { label: "Back to your account", to: "/account" },
] as const;

/** The canvas page head on its own: an eyebrow, the h1, a message and the actions, with the mark at the side.
 *  `tilt` is kept for the form pages that still pass it; the canvas head has no tilt. An address that needs no PIN (a bad
 *  form or review link) is always bare while the PIN is on: its nav's and footer's links load from the server, since a
 *  router link would draw the unpublished site in the browser, past the PIN (AppNav and AppFooter drop `bare` once
 *  SITE_PIN is unset). */
export function StatusPage({ script, title, intro, children, bare: asked }: {
  script: string; tilt?: string; title: string; intro: string; children?: React.ReactNode; bare?: boolean;
}) {
  const bare = isPinOpen(useLocation().pathname) || asked;
  return (
    <AppPage>
      <AppNav bare={bare} />
      <main id="main" tabIndex={-1} className="outline-none">
        <section aria-labelledby="status-title" className="twc-status">
          <div className="min-w-0">
            <p className="twc-eyebrow mb-3.5">{script}</p>
            <h1 id="status-title" className="twc-display">{title}</h1>
            <p className="twc-lede mt-4.5">{intro}</p>
            {children && <div className="twc-status__acts">{children}</div>}
          </div>
          <ConstellationLogo alt="" sizes="96px" className="twc-phd__mark max-sm:hidden" />
        </section>
      </main>
      <AppFooter bare={bare} />
    </AppPage>
  );
}

const noSubscribe = () => () => {};

/** Whether someone is signed in, known only in the browser (as the header's nav knows it), and never asked on a bare page. */
function useSignedIn(ask: boolean) {
  const hydrated = React.useSyncExternalStore(noSubscribe, () => true, () => false);
  const viewer = useQuery({ ...viewerQuery, staleTime: 60_000, enabled: ask }).data;
  return ask && hydrated && viewer?.signedIn === true;
}

// Both load their links from the server, which also asks for the PIN where one is needed.
export function NotFound() {
  return <NotFoundPage />;
}

// `returnTo` (a member's page, which answers a visitor with this 404) makes Log in come back to it; only a same-site
// path that is not sign-in or an API is taken (`signInNext`), anything else keeps the plain /account. Someone signed in
// (an applicant opening a member's link, say) gets the same answer without Join or Log in: her way back is her account.
export function NotFoundPage({ returnTo }: { returnTo?: string }) {
  const { pathname, href } = useLocation();
  // Asked wherever the header asks: anywhere but a PIN-open address while the PIN is on (AppNav's own bare rule).
  const signedIn = useSignedIn(!(isPinOpen(pathname) && previewOn()));
  const underEvents = pathname.startsWith("/events/") && !signedIn;
  const back = signInNext(returnTo);
  const quick = signedIn ? SIGNED_IN
    : back ? QUICK.map((l) => (l.label === "Log in" ? { ...l, to: `/auth?next=${encodeURIComponent(back)}` } : l)) : QUICK;
  return (
    <StatusPage
      script="page not found"
      title="We couldn’t find that page."
      intro="The link may be old, or the page may have moved. Head home and find your people from there."
    >
      {/* The same for every address under /events, so it says nothing about any one event. */}
      {underEvents && <p className="basis-full text-sm">If this is a members’ event, <a href={`/auth?next=${encodeURIComponent(href)}`} className="twc-inlink">log in to see it</a>.</p>}
      <a href="/" className="twc-btn">Back to home <Icon name="arrow" className="twc-arrow" /></a>
      <nav aria-label="Try instead" className="flex flex-wrap gap-x-2 text-sm text-sb-muted">
        {quick.map((l, i) => (
          <React.Fragment key={l.to}>
            {i > 0 && <span aria-hidden>·</span>}
            <a href={l.to} className="twc-inlink twc-hit">{l.label}</a>
          </React.Fragment>
        ))}
      </nav>
    </StatusPage>
  );
}

export function ErrorPage({ error, reset, bare }: ErrorComponentProps & { bare?: boolean }) {
  const router = useRouter();
  React.useEffect(() => {
    console.error("[route] render failed", error);
  }, [error]);
  return (
    <StatusPage
      script="something went wrong"
      title="That page didn’t load."
      intro="Something on our side tripped up. Try again, or head home and pick up from there."
      bare={bare}
    >
      <>
        <button
          type="button"
          className="twc-btn"
          onClick={() => {
            reset();
            void router.invalidate();
          }}
        >
          Try again <Icon name="arrow" className="twc-arrow" />
        </button>
        <a href="/" className="twc-btn twc-btn--outline">Back to home</a>
      </>
    </StatusPage>
  );
}

/** A page whose loader's reads failed (`loaded()` in `src/app/loader-outcome.ts`): says so, and Try again loads it again.
 *  Bare on an address that needs no PIN, as every status page is. */
export function LoadFailedPage() {
  const router = useRouter();
  return (
    <StatusPage
      script="couldn’t load"
      title="That page didn’t load."
      intro="We couldn’t reach the server for this page. Check your connection and try again."
    >
      <button type="button" className="twc-btn" onClick={() => void router.invalidate()}>
        Try again <Icon name="arrow" className="twc-arrow" />
      </button>
      <a href="/" className="twc-btn twc-btn--outline">Back to home</a>
    </StatusPage>
  );
}
