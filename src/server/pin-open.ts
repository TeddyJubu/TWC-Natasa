// What the private-preview PIN (site-pin.ts) leaves open, so anyone can answer a form before launch: the form pages,
// sign-in (where /join leads), the posts they make and the few server functions they call from the browser. Every
// other page, API, upload and server function still needs the PIN. No imports: vite.config.ts reads PUBLIC_FNS too.

// `/google-data` is the Google consent screen's privacy-policy URL for admin Mail: Google and the account's owner read it
// without the PIN. The legal pages are what the open forms and /join/pay link to, so they are read without it too.
/** Form pages and sign-in, matched exactly; `/f/<slug>` and `/f/<slug>/thanks` by prefix. */
export const OPEN_PAGES = new Set(["/join", "/join/thanks", "/join/pay", "/review", "/contact", "/partnerships", "/events/propose", "/events/host", "/spotlight", "/auth", "/reset-password", "/verified", "/confirm-email", "/guest", "/rsvp", "/google-data", "/unsubscribe", "/privacy", "/terms", "/code-of-conduct"]);
/**
 * A member's own page and her membership (the user's decision, 2026-12-30): approved members have to save a card on
 * /account/billing, and were never given the PIN. Neither page's HTML holds anything of hers (they are drawn in the
 * browser, `ssr: false`), and every function they call (ACCOUNT_FNS) checks her session itself. The rest of the member
 * site, /account/notifications and /admin included, stays behind the PIN.
 */
export const ACCOUNT_PAGES = new Set(["/account", "/account/billing"]);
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
// `/api/images` and `/api/lexicon/help` are /account's uploads and its "Help me write it": both refuse anyone not signed in
// before they read the body.
export const OPEN_APIS = new Set(["/api/images", "/api/lexicon/help", "/api/billing/setup", "/api/billing/setup-status", "/api/applications", "/api/confirm-email", "/api/contact", "/api/newsletter", "/api/partnerships", "/api/event-requests", "/api/review", "/api/spotlight", "/api/eve-tools", "/api/stripe/webhook", "/api/gatherings/manage", "/api/unsubscribe"]);
// `/email/` holds the pictures of the automation emails (public/email/), which a mail client fetches with no PIN cookie.
// `/api/calendar/<token>.ics` is the members' private calendar feed: calendar apps send no cookie, and the token in the
// path is the credential, checked on every request (src/features/calendar-feed/).
// `/posts/`, `/articles/` and `/media/feed/` are what a member made public (audience.ts; Natasa's request, 2026-12-23):
// their own checks answer a visitor with a public post, article or photo only, and a 404 or the sign-in note otherwise.
// `/media/avatars/` is her own portrait, cover, logo and portfolio on /account: `canSeeAvatarFolder` answers each file for
// its reader, and a visitor only the portrait of a member who said yes to visitors.
const OPEN_PREFIXES = ["/media/avatars/", "/f/", "/api/forms/", "/api/auth/", "/api/calendar/", "/assets/", "/email/", "/posts/", "/articles/", "/media/feed/"];
/** The pages of those: anyone's to open, but in the signed-in site too, so only a visitor without the PIN reads them `pinless`. */
export const isSharedPage = (pathname: string): boolean => /^\/(posts|articles)\//.test(gatePath(pathname));

/**
 * Every server function /account and /account/billing can call, the frame's bell and unread count included. Each decides
 * by her session: signed out they refuse, but for who is looking (nobody) and the public list of neighborhoods
 * (`test-built/account-without-pin.test.ts` asks each one with no session). A function a card there gains goes here.
 */
export const ACCOUNT_FNS = [
  "src/features/auth/fns.ts--sessionFn",
  "src/features/auth/fns.ts--viewerFn",
  "src/features/badges/fns.ts--memberBadgesFn",
  "src/features/billing/fns.ts--billingFn",
  "src/features/billing/fns.ts--billingPortalFn",
  "src/features/billing/fns.ts--cancelMembershipFn",
  "src/features/billing/fns.ts--choosePlanFn",
  "src/features/billing/fns.ts--keepMembershipFn",
  "src/features/billing/fns.ts--upgradeToBusinessFn",
  "src/features/cal/fns.ts--setMemberWaitlistFn",
  "src/features/calendar-feed/fns.ts--calendarFeedFn",
  "src/features/calendar-feed/fns.ts--mintCalendarFeedFn",
  "src/features/calendar-feed/fns.ts--turnOffCalendarFeedFn",
  "src/features/events/fns.ts--bookHeadshotFn",
  "src/features/events/fns.ts--bookingFn",
  "src/features/events/fns.ts--eventsFn",
  "src/features/events/fns.ts--headshotCheckoutFn",
  "src/features/events/fns.ts--headshotPaymentFn",
  "src/features/events/fns.ts--passportFn",
  "src/features/events/fns.ts--plansFn",
  "src/features/events/fns.ts--setRsvpFn",
  "src/features/guestbook/fns.ts--decideGuestbookNoteFn",
  "src/features/guestbook/fns.ts--deleteOwnGuestbookNoteFn",
  "src/features/guestbook/fns.ts--ownGuestbookFn",
  "src/features/guestbook/fns.ts--setGuestbookVisibilityFn",
  "src/features/leads/fns.ts--deleteLeadFn",
  "src/features/leads/fns.ts--markLeadFn",
  "src/features/leads/fns.ts--ownLeadsFn",
  "src/features/leads/fns.ts--profileStatsFn",
  "src/features/lexicon-ai/fns.ts--helperStateFn",
  "src/features/lexicon/fns.ts--lexiconProfileFn",
  "src/features/lexicon/fns.ts--ownLexiconFn",
  "src/features/lexicon/fns.ts--saveLexiconFn",
  "src/features/market/fns.ts--deleteMarketItemFn",
  "src/features/market/fns.ts--ownMarketFn",
  "src/features/market/fns.ts--saveMarketItemFn",
  "src/features/market/fns.ts--setMarketVisibilityFn",
  "src/features/members/fns.ts--answerWaitingPhotoFn",
  "src/features/members/fns.ts--introsFn",
  "src/features/members/fns.ts--ownProfileFn",
  "src/features/members/fns.ts--removeCoverFn",
  "src/features/members/fns.ts--removeLogoFn",
  "src/features/members/fns.ts--removePortraitFn",
  "src/features/members/fns.ts--saveProfileFn",
  "src/features/messages/fns.ts--messagesUnreadFn",
  "src/features/neighborhoods/fns.ts--findNeighborhoodFn",
  "src/features/neighborhoods/fns.ts--neighborhoodsFn",
  "src/features/notifications/fns.ts--bellFn",
  "src/features/notifications/fns.ts--markBellReadFn",
  "src/features/portfolio/fns.ts--ownPortfolioFn",
  "src/features/portfolio/fns.ts--removePortfolioPhotoFn",
  "src/features/weekly/fns.ts--answerWeeklyFn",
  "src/features/weekly/fns.ts--setWeeklyEmailFn",
  "src/features/weekly/fns.ts--weeklyEmailFn",
  "src/features/weekly/fns.ts--weeklyQuestionFn",
];

/**
 * The server functions those pages call in the browser (a client-side navigation runs their loaders). In a build each
 * gets the fixed id `open-<name>` (vite.config.ts, `serverFns.generateFunctionId`); every other function keeps its
 * default sha256 id, which no `open-` path can name. Keyed by file + export, so a namesake elsewhere stays shut.
 */
export const PUBLIC_FNS = new Set([
  ...ACCOUNT_FNS,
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
  return OPEN_PAGES.has(path) || ACCOUNT_PAGES.has(path) || OPEN_APIS.has(path) || OPEN_FNS.has(path) || OPEN_PREFIXES.some((p) => path.startsWith(p));
}
