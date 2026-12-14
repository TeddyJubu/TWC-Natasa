import * as React from "react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { UNREACHABLE_TEXT, authCall, unreachable } from "@/app/auth-call";
import { emitAuthEvent } from "@/app/auth-events";
import { fieldClass, primaryButton, secondaryButton } from "@/app/layout/app-classes";

// Two-step sign-in (audit A-23): Better Auth's two-factor endpoints, called by path, so the client bundle stays as it
// is. Admin tools need a session made with the code (src/server/guard.ts sessionActor).

type Answer = { data: unknown; error: { code?: string; status?: number } | null };
const post = (path: string, body: object) =>
  authCall((auth) => auth.$fetch(path, { method: "POST", body }) as Promise<Answer>);

const WRONG_CODE = "That code didn’t work. Check your app and try again.";
const TOO_MANY = "Too many tries. Wait a minute, then try again.";
const GENERIC = "That didn’t work right now. Please try again in a minute.";

function said(error: NonNullable<Answer["error"]>): string {
  if (unreachable(error)) return UNREACHABLE_TEXT;
  if (error.status === 429) return TOO_MANY;
  if (error.code === "INVALID_CODE" || error.code === "INVALID_BACKUP_CODE" || error.code === "INVALID_TWO_FACTOR_AUTHENTICATION") return WRONG_CODE;
  return GENERIC;
}

/** /auth, after her password: the code from her authenticator app, or one of her backup codes. */
export function SecondFactorStep({ onSignedIn, onRestart }: { onSignedIn: () => void; onRestart: () => void }) {
  const [backup, setBackup] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [expired, setExpired] = React.useState(false);
  const field = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => field.current?.focus(), [backup]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code") ?? "").replace(/\s+/g, "");
    setBusy(true); setError(null);
    const { error } = await post(backup ? "/two-factor/verify-backup-code" : "/two-factor/verify-totp", { code });
    setBusy(false);
    if (!error) onSignedIn();
    // The step lasts 10 minutes (Better Auth's two-factor cookie); after that her password is asked again.
    else if (error.code === "INVALID_TWO_FACTOR_COOKIE" || error.code === "TWO_FACTOR_NOT_ENABLED") setExpired(true);
    else {
      setError(said(error));
      // The disabled button dropped focus to the page: back to the code, which names its error (ADM-6 d).
      field.current?.focus();
    }
  }

  if (expired) {
    return (
      <div className="flex flex-col gap-[18px]">
        <p role="alert" className="twc-notice twc-notice--danger text-[15px] text-sb-danger">This sign-in timed out. Enter your password again.</p>
        <button type="button" onClick={onRestart} className="twc-btn w-full">Start again</button>
      </div>
    );
  }
  return (
    <form method="post" onSubmit={submit} className="twc-form flex flex-col gap-[18px]">
      <p className="twc-lede">{backup ? "Enter one of the backup codes you saved. Each works once." : "Enter the 6-digit code from your authenticator app."}</p>
      <div className="twc-field">
        <label htmlFor="code">{backup ? "Backup code" : "Code"}</label>
        <input ref={field} id="code" name="code" key={backup ? "backup" : "totp"} required className="twc-input" autoComplete="one-time-code"
          {...(backup ? {} : { inputMode: "numeric" as const, pattern: "[0-9 ]{6,7}" })}
          aria-invalid={error && error !== UNREACHABLE_TEXT ? true : undefined} aria-describedby={error ? "code-error" : undefined} />
        {error && <p id="code-error" role="alert" className="twc-error">{error}</p>}
      </div>
      <button type="submit" disabled={busy} aria-busy={busy || undefined} className="twc-btn mt-1 w-full">Log in</button>
      <button type="button" onClick={() => { setBackup(!backup); setError(null); }} className="inline-flex min-h-11 items-center self-center text-sm font-medium text-sb-blue-ink underline underline-offset-[3px]">
        {backup ? "Use my authenticator app" : "Use a backup code instead"}
      </button>
    </form>
  );
}

/** The key the authenticator app needs, in groups of four, from the otpauth:// address. */
const keyOf = (uri: string) => (new URL(uri).searchParams.get("secret") ?? "").replace(/(.{4})(?=.)/g, "$1 ");

type Setup = { uri: string; codes: string[] };

/**
 * Account settings' "Two-step sign-in" row, for an account with the admin role. "set-up": her password, then the key
 * for her authenticator app and her backup codes, then a code to turn it on (that session becomes an admin's).
 * "sign-in-again": this session didn't pass it (or is past 12 hours), so admin tools wait for a sign-in with the code.
 */
export function TwoStepSettings({ state, email, onSignOut, signOutError }: { state: "on" | "set-up" | "sign-in-again"; email?: string; onSignOut: () => void; signOutError?: string | null }) {
  const [step, setStep] = React.useState<"idle" | "password" | "code" | "done">("idle");
  // Setting it up asks for her password; a Google-only account has none until a reset gives it one. Unknown (null)
  // until listAccounts answers, so Set up is never offered to an account it can't work for.
  const [hasPassword, setHasPassword] = React.useState<boolean | null>(null);
  const [linkSent, setLinkSent] = React.useState(false);
  React.useEffect(() => {
    if (state !== "set-up") return;
    let active = true;
    // A lookup that fails assumes a password, as Change password does: Set up stays offered, and the server refuses
    // a wrong or missing one with its own words.
    void authCall((auth) => auth.listAccounts()).then(({ data }) => {
      if (active) setHasPassword(data ? data.some((a: { providerId: string }) => a.providerId === "credential") : true);
    });
    return () => { active = false; };
  }, [state]);
  const [setup, setSetup] = React.useState<Setup | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const headingId = React.useId();
  const first = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { if (step === "password" || step === "code") first.current?.focus(); }, [step]);

  async function start(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password") ?? "");
    setBusy(true); setError(null);
    const { data, error } = await post("/two-factor/enable", { password });
    setBusy(false);
    if (error) {
      setError(error.code === "INVALID_PASSWORD" ? "That password didn’t match. Try again." : said(error));
      return first.current?.focus(); // the button was disabled while it asked, so focus goes back to the field (ADM-6)
    }
    const { totpURI, backupCodes } = data as { totpURI: string; backupCodes: string[] };
    setSetup({ uri: totpURI, codes: backupCodes });
    setStep("code");
  }

  async function confirm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code") ?? "").replace(/\s+/g, "");
    setBusy(true); setError(null);
    const { error } = await post("/two-factor/verify-totp", { code });
    setBusy(false);
    if (error) {
      setError(said(error));
      return first.current?.focus();
    }
    setStep("done");
    emitAuthEvent("SIGNED_IN"); // her session was replaced by one made with the code: every page asks again
  }

  if (state === "sign-in-again") {
    return (
      <div className="air-mrow">
        <span className="air-lbl">Two-step sign-in</span>
        <span className="flex min-w-0 flex-col items-end gap-2 text-right">
          <span className="text-[13px]/[1.5] text-app-muted">Admin tools need a sign-in with your authenticator code, and last 12 hours.</span>
          <button type="button" onClick={onSignOut} className={secondaryButton}>Sign out and sign in again</button>
          {signOutError && <span role="alert" className="text-sm text-danger">{signOutError}</span>}
        </span>
      </div>
    );
  }
  if (state === "on" && step !== "done") {
    return (
      <div className="air-mrow">
        <span className="air-lbl">Two-step sign-in</span>
        <span className="text-[13px] font-medium text-ink">On</span>
      </div>
    );
  }
  // The reset email gives a Google-only account its password (Better Auth makes the credential); /auth can't ask for
  // it while she is signed in, so the row asks. Saving it signs her out; she signs in with it and comes back here.
  async function sendPasswordLink() {
    if (!email) return;
    setBusy(true); setError(null);
    const { error } = await authCall((auth) => auth.requestPasswordReset({ email, redirectTo: "/reset-password" }));
    setBusy(false);
    if (error && error.status !== 429) return setError(said(error));
    setLinkSent(true);
  }

  if (step === "idle" && hasPassword === false) {
    return (
      <div className="air-mrow">
        <span className="air-lbl">Two-step sign-in</span>
        <span className="flex min-w-0 flex-col items-end gap-2 text-right">
          <span className="text-[13px]/[1.5] text-app-muted">Admin tools need it, and it needs a password. You sign in with Google, so choose a password first.</span>
          {linkSent
            ? <span aria-live="polite" className="text-[13px] font-medium text-ink">We’ve emailed you a link to choose a password. Then sign in with it and set this up.</span>
            : <button type="button" onClick={() => void sendPasswordLink()} disabled={busy || !email} aria-busy={busy || undefined} className={secondaryButton}>Email me a link</button>}
          {error && <span role="alert" className="text-sm text-danger">{error}</span>}
        </span>
      </div>
    );
  }
  if (step === "idle") {
    return (
      <div className="air-mrow">
        <span className="air-lbl">Two-step sign-in</span>
        <span className="flex min-w-0 flex-col items-end gap-2 text-right">
          <span className="text-[13px]/[1.5] text-app-muted">Admin tools need it: an authenticator app asks for a code at each sign-in.</span>
          {hasPassword && <button type="button" onClick={() => setStep("password")} className={secondaryButton}>Set up</button>}
        </span>
      </div>
    );
  }
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 border-t border-air-line py-4">
      <h3 id={headingId} className="air-lbl mb-0">Two-step sign-in</h3>
      {step === "password" && (
        <form method="post" onSubmit={start} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="two-step-password" className="air-lbl mb-0">Your password</label>
            <input ref={first} id="two-step-password" name="password" type="password" required autoComplete="current-password" className={fieldClass}
              aria-invalid={error ? true : undefined} aria-describedby={error ? "two-step-error" : undefined} />
          </div>
          {error && <p id="two-step-error" role="alert" className="text-sm text-danger">{error}</p>}
          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={busy} aria-busy={busy || undefined} className={primaryButton}>Continue</button>
            <button type="button" onClick={() => { setStep("idle"); setError(null); }} className={secondaryButton}>Cancel</button>
          </div>
        </form>
      )}
      {step === "code" && setup && (
        <form method="post" onSubmit={confirm} className="flex flex-col gap-3">
          <p className="text-[13px]/[1.5]">
            In your authenticator app (Google Authenticator, 1Password, Authy…), add an account with this key, or{" "}
            <a href={setup.uri} className="air-link">open it in the app</a> on this device:
          </p>
          <p className="break-all font-mono text-[15px] tracking-wide" aria-label="Key">{keyOf(setup.uri)}</p>
          <p className="text-[13px]/[1.5]">Save these backup codes somewhere safe. Each signs you in once if you lose your phone:</p>
          <ul className="grid grid-cols-2 gap-1 font-mono text-[14px]" aria-label="Backup codes">
            {setup.codes.map((c) => <li key={c}>{c}</li>)}
          </ul>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="two-step-code" className="air-lbl mb-0">The 6-digit code your app shows</label>
            <input ref={first} id="two-step-code" name="code" required inputMode="numeric" pattern="[0-9 ]{6,7}" autoComplete="one-time-code" className={fieldClass}
              aria-invalid={error ? true : undefined} aria-describedby={error ? "two-step-error" : undefined} />
          </div>
          {error && <p id="two-step-error" role="alert" className="text-sm text-danger">{error}</p>}
          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={busy} aria-busy={busy || undefined} className={primaryButton}>Turn on</button>
          </div>
        </form>
      )}
      {step === "done" && (
        <div className="flex flex-col items-start gap-3">
          <p aria-live="polite" className={cn("text-[13px] font-medium text-ink")}>
            Two-step sign-in is on. Your app will ask for a code each time you sign in; keep your backup codes safe.
          </p>
          {/* Only an admin account has this row, and /admin is likely what sent her here (ADM-15). */}
          <Link to="/admin" className={primaryButton}>Go to admin</Link>
        </div>
      )}
    </section>
  );
}
