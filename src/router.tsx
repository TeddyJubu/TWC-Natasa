import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { getGlobalStartContext } from "@tanstack/react-start";
import { routeTree } from "./routeTree.gen";
import { ErrorPage, NotFound } from "@/app/layout/StatusPages";
import { queryDefaults } from "@/app/query-defaults";
import { rememberSiteUrl, siteUrl } from "@/app/site-url";
import { pinlessOn, previewOn, rememberPinless, rememberPreview } from "@/app/site-preview";
import { googleOn, rememberGoogle } from "@/app/google-sign-in";

/**
 * The request's CSP nonce from securityHeadersMiddleware (src/app/security-headers.ts), on the server only: the
 * router puts it on every inline SSR script and in a `csp-nonce` meta, which the browser's router reads back.
 */
export function requestNonce(): string | undefined {
  try {
    return (getGlobalStartContext() as { nonce?: string } | undefined)?.nonce;
  } catch {
    return undefined; // no request (or its middleware hasn't run): no nonce
  }
}

export const getRouter = () => {
  const queryClient = new QueryClient({ defaultOptions: queryDefaults });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // Hovering or focusing a link fetches its route chunk and loader; staleTime 0 leaves caching to TanStack Query.
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    defaultNotFoundComponent: NotFound,
    defaultErrorComponent: ErrorPage,
    ssr: { nonce: requestNonce() },
    // The site's origin goes to the browser with the page, so a page drawn there has the server's canonicals.
    // So does whether the PIN is on (src/app/site-preview.ts), so the browser draws the open pages as the server did,
    // and whether the server can sign in with Google (src/app/google-sign-in.ts).
    // And whether this visitor has no PIN on the open home (pinlessOn), so her links to pages behind it meet the gate.
    dehydrate: () => ({ site: siteUrl() ?? null, preview: previewOn(), google: googleOn(), pinless: pinlessOn() }),
    hydrate: (data: { site: string | null; preview?: boolean; google?: boolean; pinless?: boolean }) => {
      rememberSiteUrl(data.site ?? undefined);
      rememberPreview(data.preview);
      rememberPinless(data.pinless);
      rememberGoogle(data.google);
    },
  });

  return router;
};
