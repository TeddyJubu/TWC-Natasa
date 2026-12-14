import * as React from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ConstellationLogo, cn } from "@/index";
import { UNREACHABLE_TEXT, authCall, unreachable } from "@/app/auth-call";
import { AuthFrame, authCard, authEyebrow, authH, slink } from "@/app/auth-ui";
import { Icon } from "@/app/layout/twc";
import { FormAlert } from "@/ui";
import { viewerQuery } from "@/features/members/queries";

const CONFIRMED_TITLE = "Email Confirmed — The Women’s Collective";
const EXPIRED_TITLE = "Link Expired — The Women’s Collective";

// Where /confirm-email goes once her password has confirmed the address and signed her in; a bad or expired link
// comes here with ?error=TOKEN_EXPIRED|INVALID_TOKEN, for a fresh one.
export const Route = createFileRoute("/verified")({
  validateSearch: (search: Record<string, unknown>): { error?: string } =>
    ({ error: typeof search.error === "string" && search.error ? search.error : undefined }), // undefined, not left out (A-43)
  // A bad or expired link is titled for what it shows (PUB-3), never "confirmed".
  head: ({ match }) => ({
    meta: [
      { title: match.search.error ? EXPIRED_TITLE : CONFIRMED_TITLE },
      { name: "description", content: "Confirm the email address for your Women’s Collective member account." },
      { property: "og:title", content: match.search.error ? EXPIRED_TITLE : CONFIRMED_TITLE },
      { property: "og:description", content: "Confirm the email address for your member account." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      // A one-off landing for email links, like /reset-password: never indexed.
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Verified,
});

// Same words as sign-up: a resend never tells anyone whether an account exists.
const RESENT = "If this email is new to us, a confirmation link is on its way.";

function Verified() {
  const { error } = Route.useSearch();
  return (
    <AuthFrame>
      {error ? <Resend /> : <Confirmed />}
    </AuthFrame>
  );
}

function Confirmed() {
  // /confirm-email signed her in on the way here; /account sends anyone without a session to sign in.
  // Verifying can link an application that was already declined (user_verified, 0001), so don't promise entry.
  const viewer = useQuery(viewerQuery);
  const declined = viewer.data?.declined === true;
  return (
    <div className={cn(authCard, "items-center text-center")}>
      <ConstellationLogo variant="ink" alt="" sizes="44px" className="w-11" />
      <div className="flex flex-col items-center gap-3">
        <p className={authEyebrow}>email verified</p>
        <h1 className={authH}>You’re confirmed, neighbor.</h1>
      </div>
      <p className="twc-lede">
        {declined
          ? "Your email is verified. Your account shows where your application stands."
          : viewer.isSuccess ? "Your email is verified. Open your account to finish your profile — it stays private until you choose to show it." : "Your email is verified."}
      </p>
      <Link to="/account" className="twc-btn mt-1 w-full">{declined ? "Go to my account" : "Open my account"} <Icon name="arrow" className="twc-arrow" /></Link>
      {declined
        ? <Link to="/contact" className={slink}>Have a question? Contact us</Link>
        : <Link to="/join" className={slink}>Haven’t applied yet? Start your application</Link>}
    </div>
  );
}

function Resend() {
  const [busy, setBusy] = React.useState(false);
  const [sent, setSent] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "");
    setBusy(true); setSent(false); setFailed(null);
    const { error } = await authCall((auth) => auth.sendVerificationEmail({ email, callbackURL: "/verified" }));
    setBusy(false);
    // Rate limits are per address, so reporting one would confirm the account exists.
    if (!error || error.status === 429) setSent(true);
    else setFailed(unreachable(error) ? UNREACHABLE_TEXT : "We couldn’t send a link right now. Please try again in a minute.");
  }

  return (
    <div className={authCard}>
      <h1 className={authH}>This link has run its course.</h1>
      <p className="twc-lede">Confirmation links only work once and expire after a while. Pop in your email and we’ll send a fresh one.</p>
      <form method="post" onSubmit={submit} className="twc-form flex flex-col gap-[18px]">
        <div className="twc-field">
          <label htmlFor="email">Email</label>
          <input id="email" name="email" type="email" required autoComplete="email" className="twc-input" aria-describedby={failed ? "resend-error" : undefined} />
        </div>
        {failed && <FormAlert id="resend-error">{failed}</FormAlert>}
        {sent && <p role="status" className="twc-notice twc-notice--mint text-[15px]">{RESENT}</p>}
        <button type="submit" disabled={busy} aria-busy={busy || undefined} className="twc-btn mt-1 w-full">
          Send a new link <Icon name="arrow" className="twc-arrow" />
        </button>
      </form>
      <p className="text-center"><Link to="/auth" className={slink}>Already confirmed? Log in</Link></p>
    </div>
  );
}
