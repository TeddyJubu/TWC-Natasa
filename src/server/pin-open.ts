// What the private-preview PIN (site-pin.ts) leaves open, so anyone can answer a form before launch: the form pages,
// sign-in (where /join leads), the posts they make and the few server functions they call from the browser. Every
// other page, API, upload and server function still needs the PIN. No imports: vite.config.ts reads PUBLIC_FNS too.

// `/google-data` is the Google consent screen's privacy-policy URL for admin Mail: Google and the account's owner read it
// without the PIN.
/** Form pages and sign-in, matched exactly; `/f/<slug>` and `/f/<slug>/thanks` by prefix. */
export const OPEN_PAGES = new Set(["/join", "/join/thanks", "/join/pay", "/review", "/contact", "/partnerships", "/events/propose", "/events/host", "/spotlight", "/auth", "/reset-password", "/verified", "/confirm-email", "/guest", "/rsvp", "/google-data", "/unsubscribe"]);
/** The pages a visitor without the PIN reads when PIN_COMING_SOON is `home` (config.ts, `pinOpenHome`): the app's own. */
export const PIN_FRONT_PAGES = new Set(["/", "/constellations"]);
/** The body-taking routes those pages post to; `/api/forms/<slug>` and Better Auth's `/api/auth/*` by prefix. */
// `/api/eve-tools` is the Eve service on this machine, which has no PIN cookie; every call needs its signed admin token.
// `/api/newsletter` is /join's Guest plan (the email-only letter sign-up, Tiers spec §7), with its own per-IP limit.
// `/api/stripe/webhook` is Stripe, which has no PIN cookie either; every event is signed (membership payments).
// `/rsvp` and `/api/gatherings/manage` are a guest's own RSVP link (its token is the credential), which an invited guest
// (SYE-70) is emailed without ever having the PIN. Public RSVPs stay behind it.
// `/api/billing/setup` and `/api/billing/setup-status` are /join's step 5 (saving a card) and its return page.
// `/unsubscribe` and `/api/unsubscribe` are an email's one-click unsubscribe (TWCN-19): a mail provider posts to it with no
// PIN cookie, and the signed link is the credential.
export const OPEN_APIS = new Set(["/api/billing/setup", "/api/billing/setup-status", "/api/applications", "/api/confirm-email", "/api/contact", "/api/newsletter", "/api/partnerships", "/api/event-requests", "/api/review", "/api/spotlight", "/api/eve-tools", "/api/stripe/webhook", "/api/gatherings/manage", "/api/unsubscribe"]);
// `/email/` holds the pictures of the automation emails (public/email/), which a mail client fetches with no PIN cookie.
// `/api/calendar/<token>.ics` is the members' private calendar feed: calendar apps send no cookie, and the token in the
// path is the credential, checked on every request (src/features/calendar-feed/).
// `/posts/`, `/articles/` and `/media/feed/` are what a member made public (audience.ts; Natasa's request, 2026-12-23):
// their own checks answer a visitor with a public post, article or photo only, and a 404 or the sign-in note otherwise.
const OPEN_PREFIXES = ["/f/", "/api/forms/", "/api/auth/", "/api/calendar/", "/assets/", "/email/", "/posts/", "/articles/", "/media/feed/"];
/** The pages of those: anyone's to open, but in the signed-in site too, so only a visitor without the PIN reads them `pinless`. */
export const isSharedPage = (pathname: string): boolean => /^\/(posts|articles)\//.test(gatePath(pathname));

/**
 * The server functions those pages call in the browser (a client-side navigation runs their loaders). In a build each
 * gets the fixed id `open-<name>` (vite.config.ts, `serverFns.generateFunctionId`); every other function keeps its
 * default sha256 id, which no `open-` path can name. Keyed by file + export, so a namesake elsewhere stays shut.
 */
export const PUBLIC_FNS = new Set([
  "src/features/forms/fns.ts--openFormFn",
  "src/features/forms-state/fns.ts--publicFormStateFn",
  "src/features/form-copy/fns.ts--publicFormCopyFn",
  "src/features/member-links/fns.ts--openReviewFn",
  "src/features/member-links/fns.ts--openSpotlightFn",
  "src/features/applications/fns.ts--applicantFn",
  // Step 5's page (/join/pay): what her plan costs her; the signed link in its input is the credential.
  "src/features/billing/fns.ts--payQuoteFn",
  // A member's invited guest (SYE-70) has no PIN: her emailed link is the credential.
  "src/features/guest-invites/fns.ts--openGuestInviteFn",
  "src/features/guest-invites/fns.ts--acceptGuestInviteFn",
  // A post or an article by its shared link: what its writer made public, else null or a sign-in note.
  "src/features/feed/fns.ts--publicPostFn",
  "src/features/articles/fns.ts--articleFn",
  // The home page's North Brooklyn member number: one count, nothing about any member.
  "src/features/member-count/fns.ts--openMemberCountFn",
]);
const fnName = (entry: string) => entry.slice(entry.indexOf("--") + 2);
const OPEN_FNS = new Set([...PUBLIC_FNS].map((e) => `/_serverFn/open-${fnName(e)}`));

/** vite.config.ts: the fixed id for a public function, undefined (the default id) for the rest. */
// The compiler names each handler `<export>_createServerFn_handler`.
export const publicFnId = ({ filename, functionName }: { filename: string; functionName: string }) => {
  const name = functionName.replace(/_createServerFn_handler$/, "");
  return PUBLIC_FNS.has(`${filename.replace(/^\//, "")}--${name}`) ? `open-${name}` : undefined;
};

/**
 * The path as the router reads it, which is what the gate decides on (audit A-18): server.mjs's door has already
 * refused anything it would decode or re-read, so what is left is case, which the router ignores, and a trailing
 * slash, which it trims. A server function's id is matched exactly by Start, so it keeps its case.
 */
export function gatePath(pathname: string): string {
  const path = pathname.startsWith("/_serverFn/") ? pathname : pathname.toLowerCase();
  return path.length > 1 ? path.replace(/\/+$/, "") || "/" : path;
}

/** True when this path needs no PIN, read as the router reads it (`gatePath`), so the gate and the status pages agree. */
export function isPinOpen(pathname: string): boolean {
  const path = gatePath(pathname);
  return OPEN_PAGES.has(path) || OPEN_APIS.has(path) || OPEN_FNS.has(path) || OPEN_PREFIXES.some((p) => path.startsWith(p));
}
