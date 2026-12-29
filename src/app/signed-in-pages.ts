// The signed-in addresses: every route under `_authenticated`, /directory (signed out, the visitor's page of it, as
// private to search), and anything below them (src/app/route-walk.test.ts walks them). Case-insensitive like the router, so /Account is one too. The server marks them noindex
// (src/app/security-headers.ts) and a 404 under one is drawn in the member frame (src/app/layout/StatusPages.tsx), so
// this module stays free of server code.
const SIGNED_IN_PAGES = /^\/(account|directory|feed|rooms|messages|calendar|zoom|my-articles|admin)(\/|$)/i;
export const isSignedInPage = (pathname: string) => SIGNED_IN_PAGES.test(pathname);
