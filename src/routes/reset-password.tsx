import * as React from "react";
import { NeedsScript } from "@/app/layout/NeedsScript";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { UNREACHABLE_TEXT, authCall, unreachable } from "@/app/auth-call";
import { emitAuthEvent } from "@/app/auth-events";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { AuthFrame, authCard, authEyebrow, authForm, authH } from "@/app/auth-ui";
import { Icon } from "@/app/layout/twc";
import { Button, ButtonLink, Field, FormAlert, Notice, PasswordField } from "@/ui";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "Choose a New Password — The Women’s Collective" },
      { name: "description", content: "Set a new password for your Women’s Collective member account." },
      { property: "og:title", content: "Choose a New Password — The Women’s Collective" },
      { property: "og:description", content: "Set a new password for your member account." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      // A one-off page reached from an emailed link, never for search engines.
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ResetPassword,
});

type Status = "checking" | "ready" | "invalid" | "expired" | /** Saved, in a browser signed in to another account. */ "other";
const SAVE_FAILED = "We couldn’t save your password. Please try again.";

function ResetPassword() {
  const navigate = useNavigate();
  const [status, setStatus] = React.useState<Status>("checking");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // The form leaves when its link turns out to be used: focus goes to the words that say so.
  const land = useFocusLanding();
  const news = React.useRef<HTMLDivElement>(null);

  // Better Auth's emailed link checks the token, then lands here with ?token=… or ?error=INVALID_TOKEN.
  const [token, setToken] = React.useState<string | null>(null);
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const found = params.get("token");
    setToken(found);
    setStatus(params.has("error") ? "expired" : found ? "ready" : "invalid");
  }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true); setError(null);
    const password = String(new FormData(e.currentTarget).get("password") ?? "");
    const before = (await authCall((auth) => auth.getSession())).data?.user.id;
    const { error } = await authCall((auth) => auth.resetPassword({ newPassword: password, token: token ?? "" }));
    // Sessions are revoked on reset, so she signs in with the new password; /auth says it worked. A reset that
    // confirmed her address ("I don't know it" on /confirm-email) signed her in on its answer: other tabs hear it, and
    // she lands on /verified, which the preview PIN leaves open, as a confirmation by password does.
    // Someone else's session that was here before is neither: the reset wasn't for it.
    const after = error ? undefined : (await authCall((auth) => auth.getSession())).data?.user.id;
    const signedIn = !!after && after !== before;
    setBusy(false);
    if (signedIn) emitAuthEvent("SIGNED_IN");
    if (!error && after && !signedIn) { land(() => news.current); setStatus("other"); }
    else if (!error) void navigate(signedIn ? { to: "/verified" } : { to: "/auth", search: { reset: "done" } });
    else if (unreachable(error)) setError(UNREACHABLE_TEXT);
    else if (error.code === "INVALID_TOKEN") { land(() => news.current); setStatus("expired"); }
    else setError(error.code?.startsWith("PASSWORD_TOO") && error.message ? error.message : SAVE_FAILED); // the rule, or one safe line
  }

  const bad = status === "invalid" || status === "expired";
  return (
    <AuthFrame>
      <div className={authCard}>
        <span className={authEyebrow}>Account</span>
        <h1 className={authH}>Choose a new password.</h1>
        {status === "checking" && <><p role="status" className="air-wait text-sb-muted">Checking your reset link…</p><NeedsScript /></>}
        {bad && (
          <>
            <FormAlert ref={news} tabIndex={-1}>
              {status === "expired"
                ? "This reset link has expired or was already used."
                : "This link isn’t valid for resetting a password. Open the newest link from your email, or ask for a fresh one."}
            </FormAlert>
            <ButtonLink to="/auth" search={{ mode: "forgot" }} variant="outline" className="w-full">
              Request a new link <Icon name="arrow" className="twc-arrow" />
            </ButtonLink>
          </>
        )}
        {status === "other" && (
          <>
            <div ref={news} tabIndex={-1} className="outline-none">
              <Notice role="status">Your new password is saved. This browser is still signed in to a different account: sign out of it first, then sign in with your new password.</Notice>
            </div>
            <ButtonLink to="/account" variant="outline" className="w-full">
              Go to that account <Icon name="arrow" className="twc-arrow" />
            </ButtonLink>
          </>
        )}
        {status === "ready" && (
          <>
            <p className="twc-lede">Set a new password for your member account.</p>
            <form method="post" onSubmit={submit} className={authForm}>
              {/* A server out of reach says nothing about the password, so it isn't the field's error. */}
              <Field id="password" label="New password" hint="At least 8 characters." error={error !== UNREACHABLE_TEXT ? error : undefined}>
                <PasswordField name="password" minLength={8} required autoComplete="new-password" />
              </Field>
              {error === UNREACHABLE_TEXT && <FormAlert>{error}</FormAlert>}
              <Button type="submit" busy={busy} className="mt-1 w-full">
                Save password <Icon name="arrow" className="twc-arrow" />
              </Button>
            </form>
          </>
        )}
      </div>
    </AuthFrame>
  );
}
