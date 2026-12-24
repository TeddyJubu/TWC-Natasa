import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  createRootRouteWithContext,
  HeadContent,
  Scripts,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect, useRef, type ReactNode } from "react";
import { handleAuthEvent, onAuthEvent } from "@/app/auth-events";
import { NOT_FOUND_TITLE, OG_IMAGE, coverImage, currentPathname, isNotFound, parseSiteUrl, siteSeo } from "@/app/seo";
import { useRouteFocus } from "@/app/layout/route-focus";
import { useHashLanding } from "@/app/layout/hash-landing";
import { pinGateNavigation } from "@/app/site-preview";
import { PendingLine } from "@/app/layout/PendingLine";

import appCss from "../styles.css?url";
import { displayFontUrl } from "@/index";
import { monoFontUrl, serifFontUrl, serifItalicFontUrl } from "@/app/fonts";
import { siteUrl } from "@/app/site-url";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  // On the open home, a visitor without the PIN reaches the pages behind it only through the server's gate.
  beforeLoad: ({ location, preload }) => pinGateNavigation({ location, preload }),
  head: ({ matches }) => {
    // Read per call so tests can stub it; unset or invalid means no absolute-URL tags at all.
    const seo = siteSeo(siteUrl(), currentPathname(matches), coverImage(matches, parseSiteUrl(siteUrl())) ?? OG_IMAGE);
    // The not-found page has its own title, never the home page's.
    const missing = isNotFound(matches);
    return {
      meta: [
        { charSet: "utf-8" },
        { name: "viewport", content: "width=device-width, initial-scale=1" },
        ...(missing
          ? [{ title: NOT_FOUND_TITLE }, { name: "robots", content: "noindex" }]
          : [{ title: "The Women’s Collective — Brooklyn, Queens and Manhattan" }]),
        { name: "description", content: "A community for women founders, entrepreneurs, creatives, freelancers, professionals, and neighbors across Brooklyn, Queens and Manhattan." },
        { property: "og:type", content: "website" },
        { property: "og:site_name", content: "The Women’s Collective" },
        { property: "og:locale", content: "en_US" },
        { name: "twitter:card", content: "summary_large_image" },
        ...seo.meta,
      ],
      links: [
        { rel: "stylesheet", href: appCss },
        // Archivo sets every page's text, Instrument Serif (and its italic, the <i> word) nearly every live h1 and IBM Plex
        // Mono 500 the labels, nav and footer; fetch all four with the CSS instead of after layout (T25, audit A-75), so
        // none swaps in after the first paint and moves the page. Their Latin Extended files load only when a page uses
        // those letters.
        { rel: "preload", href: displayFontUrl, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
        { rel: "preload", href: serifFontUrl, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
        { rel: "preload", href: serifItalicFontUrl, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
        { rel: "preload", href: monoFontUrl, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
        // The constellation star on a white tile (public/), so it reads on light and dark tabs alike.
        { rel: "icon", href: "/favicon.ico", sizes: "48x48" },
        { rel: "icon", href: "/favicon.png", type: "image/png", sizes: "192x192" },
        { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
        // The web app manifest (display standalone): an iPhone delivers browser push only to a home-screen web app (TWCN-19).
        { rel: "manifest", href: "/manifest.webmanifest" },
        ...seo.links,
      ],
    };
  },
  shellComponent: RootShell,
  component: RootComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

/** After the first paint, when the browser is idle: the lower sections are laid out for good (twc-sections.css). */
function useDrawn() {
  useEffect(() => {
    const mark = () => { document.documentElement.dataset.drawn = ""; };
    if (typeof window.requestIdleCallback !== "function") {
      const later = setTimeout(mark, 500); // Safari
      return () => clearTimeout(later);
    }
    const idle = window.requestIdleCallback(mark, { timeout: 2000 });
    return () => window.cancelIdleCallback(idle);
  }, []);
}

// Keep this root providers-only: every page brings its own chrome.
function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();
  // Focus only, no markup. resolvedLocation changes only once the new
  // page (lazy chunk, loaders) has rendered; location changes at navigation start, while the old page is still up.
  const resolvedPathname = useRouterState({ select: (s) => (s.resolvedLocation ?? s.location).pathname });
  useRouteFocus(resolvedPathname);
  useDrawn();
  useHashLanding(resolvedPathname, router.history);
  // The page drawn: the committed leaf match, which changes only when the next page's loaders have answered (audit
  // A-41). The address changes when a navigation starts, so keying on it tore down the page being left and drew it
  // again, empty, while the next one loaded.
  const drawnPathname = useRouterState({ select: (s) => s.matches.at(-1)?.pathname });
  // The page the visitor landed on arrives drawn by the server and is shown at once: fading it in from nothing hid the
  // whole first paint for 300 ms (and Chrome then never reports its first contentful paint). Every page after the first
  // navigation fades in. The ref only ever goes from the landing path to undefined, so a second render reads the same.
  const landed = useRef<string | undefined>(drawnPathname);
  if (landed.current !== drawnPathname) landed.current = undefined;
  // Sign-ins and sign-outs (this tab or another) refresh the router and the caches.
  useEffect(
    () => onAuthEvent((event) => handleAuthEvent(event, queryClient, () => {
      router.clearCache(); // pages kept for Back, with what they loaded for someone else
      void router.invalidate();
    })),
    [router, queryClient],
  );

  return (
    <QueryClientProvider client={queryClient}>
      <PendingLine />
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <div key={drawnPathname} className={landed.current === undefined ? "motion-route-in" : undefined}>
        <Outlet />
      </div>
    </QueryClientProvider>
  );
}
