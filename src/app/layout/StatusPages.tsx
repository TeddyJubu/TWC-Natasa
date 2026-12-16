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
import { MemberFrame } from "@/features/account/MemberFrame";
import { isSignedInPage } from "@/app/signed-in-pages";
import { Button, ButtonAnchor, Eyebrow, Heading, Lede } from "@/ui";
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
        <StatusSection script={script} title={title} intro={intro}>{children}</StatusSection>
      </main>
      <AppFooter bare={bare} />
    </AppPage>
  );
}

/** The status page's head alone, for a frame of its own (the member frame's 404, `MemberNotFound`). */
export function StatusSection({ script, title, intro, children }: { script: string; title: string; intro: string; children?: React.ReactNode }) {
  return (
    <section aria-labelledby="status-title" className="twc-status">
      <div className="min-w-0">
        <Eyebrow className="mb-3.5">{script}</Eyebrow>
        <Heading level={1} id="status-title">{title}</Heading>
        <Lede className="mt-4.5">{intro}</Lede>
        {children && <div className="twc-status__acts">{children}</div>}
      </div>
      <ConstellationLogo alt="" sizes="96px" className="twc-phd__mark max-sm:hidden" />
    </section>
  );
}

const noSubscribe = () => () => {};

/**
 * Whether someone is signed in, known only in the browser (as the header's nav knows it), and never asked on a bare page.
 * `known` turns true once that is settled: at once where nobody is asked, else when the answer (or its failure) is in.
 */
function useSignedIn(ask: boolean) {
  const hydrated = React.useSyncExternalStore(noSubscribe, () => true, () => false);
  const viewer = useQuery({ ...viewerQuery, staleTime: 60_000, enabled: ask });
  return { signedIn: ask && hydrated && viewer.data?.signedIn === true, known: hydrated && (!ask || viewer.data !== undefined || viewer.isError) };
}

/** The 404 in the member frame (UX audit GLB-02), loaded only for someone signed in: AirShell stays out of every page's chunk. */
const MemberNotFound = React.lazy(() => import("./MemberNotFound"));

// Both load their links from the server, which also asks for the PIN where one is needed.
export function NotFound() {
  return <NotFoundPage />;
}

// `returnTo` (a member's page, which answers a visitor with this 404) makes Log in come back to it; only a same-site
// path that is not sign-in or an API is taken (`signInNext`), anything else keeps the plain /account. Someone signed in
// (an applicant opening a member's link, say) gets the same answer without Join or Log in: her way back is her account.
// Signed in, the same words in the member frame she was in (AirShell), not the public header and footer (UX audit
// GLB-02). Under a signed-in address (/account/…, src/app/signed-in-pages.ts) the member frame's loading line stands
// until the browser knows who is looking, so a member never sees the public header flash first; a visitor then gets the
// public 404 as anywhere else.
export function NotFoundPage({ returnTo }: { returnTo?: string }) {
  const { pathname, href } = useLocation();
  // Asked wherever the header asks: anywhere but a PIN-open address while the PIN is on (AppNav's own bare rule).
  const { signedIn, known } = useSignedIn(!(isPinOpen(pathname) && previewOn()));
  const underEvents = pathname.startsWith("/events/") && !signedIn;
  const back = signInNext(returnTo);
  const quick = signedIn ? SIGNED_IN
    : back ? QUICK.map((l) => (l.label === "Log in" ? { ...l, to: `/auth?next=${encodeURIComponent(back)}` } : l)) : QUICK;
  const words = { script: "page not found", title: "We couldn’t find that page.", intro: "The link may be old, or the page may have moved. Head home and find your people from there." };
  const acts = (
    <>
      {/* The same for every address under /events, so it says nothing about any one event. */}
      {underEvents && <p className="basis-full text-sm">If this is a members’ event, <a href={`/auth?next=${encodeURIComponent(href)}`} className="twc-inlink">log in to see it</a>.</p>}
      <ButtonAnchor href="/">Back to home <Icon name="arrow" className="twc-arrow" /></ButtonAnchor>
      <nav aria-label="Try instead" className="flex flex-wrap gap-x-2 text-sm text-sb-muted">
        {quick.map((l, i) => (
          <React.Fragment key={l.to}>
            {i > 0 && <span aria-hidden>·</span>}
            <a href={l.to} className="twc-inlink twc-hit">{l.label}</a>
          </React.Fragment>
        ))}
      </nav>
    </>
  );
  // The frame's line says what is already known, that the page is missing: without JavaScript it is what stays (under
  // the frame's links home, to the feed, the calendar and her profile, and the 404 status).
  if (signedIn) return <React.Suspense fallback={<MemberFrame label={words.title} />}><MemberNotFound {...words}>{acts}</MemberNotFound></React.Suspense>;
  if (!known && isSignedInPage(pathname)) return <MemberFrame label={words.title} />;
  return <StatusPage {...words}>{acts}</StatusPage>;
}

/** The error pages' way on: the button works until the page has been asked for again, then whatever came is drawn. */
function TryAgain({ onRetry }: { onRetry: () => Promise<unknown> }) {
  const [trying, setTrying] = React.useState(false);
  const retry = () => {
    const done = () => setTrying(false);
    setTrying(true);
    void onRetry().then(done, done);
  };
  return (
    <>
      <Button busy={trying} busyLabel="Trying…" onClick={retry}>Try again <Icon name="arrow" className="twc-arrow" /></Button>
      <ButtonAnchor variant="outline" href="/">Back to home</ButtonAnchor>
    </>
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
      <TryAgain onRetry={() => { reset(); return router.invalidate(); }} />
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
      <TryAgain onRetry={() => router.invalidate()} />
    </StatusPage>
  );
}
