import * as React from "react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { cn } from "@/index";
import { UNREACHABLE_TEXT } from "@/app/auth-call";
import { emitAuthEvent } from "@/app/auth-events";
import { AuthFrame, authCard, authH, slink } from "@/app/auth-ui";
import { Icon } from "@/app/layout/twc";
import { FormAlert } from "@/ui";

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

  React.useEffect(() => {
    const found = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
    setToken(found);
    setStatus(found ? "ready" : "bad");
  }, []);

  function answered(answer: Answer) {
    setBusy(false);
    if (answer.status === "confirmed") {
      emitAuthEvent("SIGNED_IN"); // other tabs refresh to the session she now has, as after /auth's sign-in
      void navigate({ to: "/verified" });
    }
    else if (answer.status === "already") void navigate({ to: "/auth" });
    else if (answer.status === "reset") setStatus("reset");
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
        <span className="twc-eyebrow">Account</span>
        <h1 className={authH}>{status === "reset" ? "Check your email." : "Confirm your email."}</h1>
        {status === "checking" && <p role="status" className="text-sb-muted">Opening your confirmation link…</p>}
        {status === "bad" && (
          <>
            <FormAlert>This link isn’t complete. Open the newest confirmation link from your email, or ask for a fresh one.</FormAlert>
            <Link to="/verified" search={{ error: "INVALID_TOKEN" }} className="twc-btn twc-btn--outline w-full">
              Send a new link <Icon name="arrow" className="twc-arrow" />
            </Link>
          </>
        )}
        {status === "reset" && (
          <p role="status" className="twc-lede">
            We’ve sent you a link to choose a new password. Once it’s saved, your email is confirmed and you’re signed in.
          </p>
        )}
        {status === "ready" && (
          <>
            <p className="twc-lede">Enter the password you chose when you made your account.</p>
            <form method="post" onSubmit={submit} className="twc-form flex flex-col gap-[18px]">
              <div className="twc-field">
                <label htmlFor="password">Password</label>
                <input id="password" name="password" type="password" required autoComplete="current-password" className="twc-input"
                  aria-invalid={error && error !== UNREACHABLE_TEXT ? true : undefined} aria-describedby={cn(error && "password-error")} />
                {error && <p id="password-error" role="alert" className="twc-error">{error}</p>}
              </div>
              <button type="submit" disabled={busy} aria-busy={busy || undefined} className="twc-btn mt-1 w-full">
                Confirm my email <Icon name="arrow" className="twc-arrow" />
              </button>
            </form>
            <button type="button" onClick={forgot} disabled={busy} className={cn(slink, "self-center")}>I don’t know it</button>
          </>
        )}
      </div>
    </AuthFrame>
  );
}
