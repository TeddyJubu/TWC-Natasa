import * as React from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ConstellationLogo, cn } from "@/index";
import { UNREACHABLE_TEXT, authCall, unreachable } from "@/app/auth-call";
import { AuthFrame, authCard, authEyebrow, authForm, authH } from "@/app/auth-ui";
import { Icon } from "@/app/layout/twc";
import { Button, ButtonLink, Field, FormAlert, Input, Notice, TextLink } from "@/ui";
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
      <ButtonLink to="/account" className="mt-1 w-full">{declined ? "Go to my account" : "Open my account"} <Icon name="arrow" className="twc-arrow" /></ButtonLink>
      {declined
        ? <TextLink to="/contact" className="twc-hit text-sm">Have a question? Contact us</TextLink>
        : <TextLink to="/join" className="twc-hit text-sm">Haven’t applied yet? Start your application</TextLink>}
    </div>
  );
}

function Resend() {
  const [busy, setBusy] = React.useState(false);
  const [sent, setSent] = React.useState(false);
  const [confirmed, setConfirmed] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "");
    setBusy(true); setSent(false); setConfirmed(false); setFailed(null);
    const { error } = await authCall((auth) => auth.sendVerificationEmail({ email, callbackURL: "/verified" }));
    setBusy(false);
    // Rate limits are per address, so reporting one would confirm the account exists.
    if (!error || error.status === 429) setSent(true);
    // Answered only to someone signed in, about her own address, so it tells a stranger nothing.
    else if (error.code === "EMAIL_ALREADY_VERIFIED") setConfirmed(true);
    // A shared computer: Better Auth sends only to the address signed in here, however often she asks.
    else if (error.code === "EMAIL_MISMATCH") setFailed("This browser is signed in to a different account. Sign out of it first, then ask for the link again.");
    else setFailed(unreachable(error) ? UNREACHABLE_TEXT : "We couldn’t send a link right now. Please try again in a minute.");
  }

  return (
    <div className={authCard}>
      <h1 className={authH}>This link has run its course.</h1>
      <p className="twc-lede">Confirmation links only work once and expire after a while. Pop in your email and we’ll send a fresh one.</p>
      <form method="post" onSubmit={submit} className={authForm}>
        <Field id="email" label="Email">
          <Input name="email" type="email" required autoComplete="email" aria-describedby={failed ? "resend-error" : undefined} />
        </Field>
        {failed && <FormAlert id="resend-error">{failed}</FormAlert>}
        {sent && <Notice tone="ok" className="text-[15px]">{RESENT}</Notice>}
        {confirmed && <Notice tone="ok" className="text-[15px]"><p>Your email is already confirmed. <TextLink to="/account">Open my account</TextLink></p></Notice>}
        <Button type="submit" busy={busy} busyLabel="Sending…" className="mt-1 w-full">
          Send a new link <Icon name="arrow" className="twc-arrow" />
        </Button>
      </form>
      <p className="text-center text-sm"><TextLink to="/auth" className="twc-hit">Already confirmed? Log in</TextLink></p>
    </div>
  );
}
