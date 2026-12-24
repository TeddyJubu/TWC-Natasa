import * as React from "react";
import { NeedsScript } from "@/app/layout/NeedsScript";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { UNREACHABLE_TEXT } from "@/app/auth-call";
import { emitAuthEvent } from "@/app/auth-events";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { AuthFrame, authCard, authEyebrow, authForm, authH } from "@/app/auth-ui";
import { Icon } from "@/app/layout/twc";
import { Button, ButtonLink, Field, FormAlert, PasswordField, TextButton } from "@/ui";

// Where every email-confirmation link lands (auth.server.ts), with its token in the fragment. The link proves the
// mailbox; the password typed here proves she is the one who signed up (audit A-09). "I don't know it" sends a
// password reset instead, after which she signs in, confirmed. Success goes on to /verified, signed in.
export const Route = createFileRoute("/confirm-email")({
  head: () => ({
    meta: [
      { title: "Confirm Your Email — The Women’s Collective" },
      { name: "description", content: "Confirm the email address for your Women’s Collective member account." },
      { property: "og:title", content: "Confirm Your Email — The Women’s Collective" },
      { property: "og:description", content: "Confirm the email address for your member account." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      // A one-off page reached from an emailed link, never for search engines.
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ConfirmEmail,
});

type Status = "checking" | "ready" | "reset" | "bad";
type Answer = { status?: "confirmed" | "already" | "reset"; error?: string; code?: string };

async function send(body: object): Promise<Answer> {
  try {
    const res = await fetch("/api/confirm-email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return ((await res.json().catch(() => ({}))) ?? {}) as Answer;
  } catch {
    return { error: UNREACHABLE_TEXT, code: "UNREACHABLE" };
  }
}

function ConfirmEmail() {
  const navigate = useNavigate();
  const [status, setStatus] = React.useState<Status>("checking");
  const [token, setToken] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // The form leaves with the answer: focus goes to what replaces it.
  const land = useFocusLanding();
  const news = React.useRef<HTMLParagraphElement>(null);

  React.useEffect(() => {
    const read = () => {
      const found = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
      setToken(found);
      setStatus(found ? "ready" : "bad");
      setError(null);
    };
    read();
    // A newer link opened in this same tab changes only the fragment.
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  function answered(answer: Answer) {
    setBusy(false);
    if (answer.status === "confirmed") {
      emitAuthEvent("SIGNED_IN"); // other tabs refresh to the session she now has, as after /auth's sign-in
      void navigate({ to: "/verified" });
    }
    else if (answer.status === "already") void navigate({ to: "/auth" });
    else if (answer.status === "reset") { land(() => news.current); setStatus("reset"); }
    else if (answer.code === "TOKEN_EXPIRED" || answer.code === "INVALID_TOKEN") void navigate({ to: "/verified", search: { error: answer.code } });
    else setError(answer.error || "Something went wrong. Please try again.");
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password") ?? "");
    setBusy(true); setError(null);
    answered(await send({ token, password }));
  }

  async function forgot() {
    setBusy(true); setError(null);
    answered(await send({ token, forgot: true }));
  }

  return (
    <AuthFrame>
      <div className={authCard}>
        <span className={authEyebrow}>Account</span>
        <h1 className={authH}>{status === "reset" ? "Check your email." : "Confirm your email."}</h1>
        {status === "checking" && <><p role="status" className="air-wait text-sb-muted">Opening your confirmation link…</p><NeedsScript /></>}
        {status === "bad" && (
          <>
            <FormAlert>This link isn’t complete. Open the newest confirmation link from your email, or ask for a fresh one.</FormAlert>
            <ButtonLink to="/verified" search={{ error: "INVALID_TOKEN" }} variant="outline" className="w-full">
              Send a new link <Icon name="arrow" className="twc-arrow" />
            </ButtonLink>
          </>
        )}
        {status === "reset" && (
          <p ref={news} tabIndex={-1} role="status" className="twc-lede outline-none">
            We’ve sent you a link to choose a new password. Once it’s saved, your email is confirmed and you’re signed in.
          </p>
        )}
        {status === "ready" && (
          <>
            <p className="twc-lede">Enter the password you chose when you made your account.</p>
            <form method="post" onSubmit={submit} className={authForm}>
              {/* A server out of reach says nothing about the password, so it isn't the field's error. */}
              <Field id="password" label="Password" error={error !== UNREACHABLE_TEXT ? error : undefined}>
                <PasswordField name="password" required autoComplete="current-password" />
              </Field>
              {error === UNREACHABLE_TEXT && <FormAlert>{error}</FormAlert>}
              <Button type="submit" busy={busy} className="mt-1 w-full">
                Confirm my email <Icon name="arrow" className="twc-arrow" />
              </Button>
            </form>
            <TextButton onClick={forgot} disabled={busy} className="self-center text-sm">I don’t know it</TextButton>
          </>
        )}
      </div>
    </AuthFrame>
  );
}
