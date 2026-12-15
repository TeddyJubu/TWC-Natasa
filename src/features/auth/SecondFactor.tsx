import * as React from "react";
import { UNREACHABLE_TEXT, authCall, unreachable } from "@/app/auth-call";
import { emitAuthEvent } from "@/app/auth-events";
import { Button, ButtonLink, Field, FormAlert, Input, PasswordField, TextButton } from "@/ui";

// Two-step sign-in (audit A-23): a 6-digit code we email at each password sign-in (owner's decision, 2026-12-15: email
// instead of an authenticator app). Better Auth's two-factor endpoints, called by path, so the client bundle stays as
// it is. Admin tools need a session made with the code (src/server/guard.ts sessionActor).

type Answer = { data: unknown; error: { code?: string; status?: number } | null };
const post = (path: string, body: object) =>
  authCall((auth) => auth.$fetch(path, { method: "POST", body }) as Promise<Answer>);

const WRONG_CODE = "That code didn’t work. Check the email and try again.";
const OLD_CODE = "That code has run out. Send a new one.";
const TOO_MANY = "Too many tries. Wait a few minutes, then try again.";
const GENERIC = "That didn’t work right now. Please try again in a minute.";

function said(error: NonNullable<Answer["error"]>): string {
  if (unreachable(error)) return UNREACHABLE_TEXT;
  if (error.code === "TOO_MANY_CODES") return "We’ve sent you several codes. Use the newest one, or wait a few minutes and send another.";
  if (error.code === "CODE_NOT_SENT") return "We couldn’t send the email just now. Please try again in a minute.";
  if (error.status === 429) return TOO_MANY;
  if (error.code === "INVALID_CODE" || error.code === "INVALID_BACKUP_CODE" || error.code === "INVALID_TWO_FACTOR_AUTHENTICATION") return WRONG_CODE;
  if (error.code === "OTP_HAS_EXPIRED" || error.code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE") return OLD_CODE;
  return GENERIC;
}

type SendState = "sending" | "sent" | "again" | "failed" | null;

/** /auth, after her password: the code we email her (sent as the step opens, again on request), or a saved backup code. */
export function SecondFactorStep({ onSignedIn, onRestart }: { onSignedIn: () => void; onRestart: () => void }) {
  const [backup, setBackup] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [expired, setExpired] = React.useState(false);
  // Too little of the step is left for a new code: the one she has still works, and starting again sends another.
  const [ending, setEnding] = React.useState(false);
  // "sending" until the first code is on its way; "again" once she asked for another; null while another is asked for.
  const [sent, setSentState] = React.useState<SendState>("sending");
  // The same, for sendCode to read without being made again on each change.
  const sentNow = React.useRef<SendState>("sending");
  const setSent = React.useCallback((next: SendState) => { sentNow.current = next; setSentState(next); }, []);
  const field = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => field.current?.focus(), [backup]);

  const sendCode = React.useCallback(async (again: boolean) => {
    const before = sentNow.current;
    setSent(again ? null : "sending"); setError(null);
    const { error } = await post("/two-factor/send-otp", {});
    if (!error) return setSent(again ? "again" : "sent");
    // A refused resend leaves the code she already has working, so the line about it stays.
    setSent(again && before !== "failed" ? before : "failed");
    if (error.code === "INVALID_TWO_FACTOR_COOKIE") setExpired(true);
    else if (error.code === "SIGN_IN_ENDING") {
      setEnding(true);
      setError("There isn’t time left in this sign-in for a new code. Use the one you have, or start again for a new one.");
    } else setError(said(error));
  }, [setSent]);
  // Once per step: StrictMode's second effect run finds it already asked.
  const asked = React.useRef(false);
  React.useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void sendCode(false);
  }, [sendCode]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code") ?? "").replace(/\s+/g, "");
    setBusy(true); setError(null);
    const { error } = await post(backup ? "/two-factor/verify-backup-code" : "/two-factor/verify-otp", { code });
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
        <FormAlert>This sign-in timed out. Enter your password again.</FormAlert>
        <Button onClick={onRestart} className="w-full">Start again</Button>
      </div>
    );
  }
  return (
    <form method="post" onSubmit={submit} className="twc-form flex flex-col gap-[18px]">
      <p className="twc-lede" aria-live="polite">
        {backup ? "Enter one of the backup codes you saved. Each works once."
          : sent === "sending" ? "Sending a 6-digit code to your email…"
          : sent === "again" ? "We’ve sent a new code. Use the newest one; it works for 10 minutes."
          : sent === "failed" ? "We couldn’t send your code just now."
          : "We’ve emailed you a 6-digit code. Enter it here; it works for 10 minutes."}
      </p>
      {/* A server out of reach says nothing about the code, so the field isn't marked wrong. */}
      <Field id="code" label={backup ? "Backup code" : "Code"} error={error !== UNREACHABLE_TEXT ? error : undefined}>
        <Input ref={field} name="code" key={backup ? "backup" : "email"} required autoComplete="one-time-code"
          {...(backup ? {} : { inputMode: "numeric" as const, pattern: "[0-9 ]{6,7}" })} />
      </Field>
      {error === UNREACHABLE_TEXT && <FormAlert>{error}</FormAlert>}
      <Button type="submit" busy={busy} className="mt-1 w-full">Log in</Button>
      {!backup && (ending
        ? <TextButton onClick={onRestart} className="self-center text-sm">Start again</TextButton>
        : (
          <TextButton onClick={() => void sendCode(true)} disabled={sent === null || sent === "sending"} className="self-center text-sm">
            Send a new code
          </TextButton>
        ))}
      <TextButton onClick={() => { setBackup(!backup); setError(null); }} className="self-center text-sm">
        {backup ? "Use the emailed code" : "Use a backup code instead"}
      </TextButton>
    </form>
  );
}

/**
 * Account settings' "Two-step sign-in" row, for an account with the admin role. "set-up": her password, then a code
 * we email her, to turn it on (that session becomes an admin's). "sign-in-again": this session didn't pass it (or is
 * past 12 hours), so admin tools wait for a sign-in with the code.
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
  // Kept for "Send a new code", which asks with it again.
  const password = React.useRef("");
  const [busy, setBusy] = React.useState(false);
  const [resent, setResent] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const headingId = React.useId();
  const first = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { if (step === "password" || step === "code") first.current?.focus(); }, [step]);

  /** Emails her a code, with her password: the server sends one only for it. */
  async function sendCode(): Promise<string | null> {
    const { error } = await post("/two-factor/send-otp", { password: password.current });
    if (!error) return null;
    return error.code === "INVALID_PASSWORD" ? "That password didn’t match. Try again." : said(error);
  }

  async function start(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    password.current = String(new FormData(e.currentTarget).get("password") ?? "");
    setBusy(true); setError(null);
    const failed = await sendCode();
    setBusy(false);
    if (failed) {
      setError(failed);
      return first.current?.focus(); // the button was disabled while it asked, so focus goes back to the field (ADM-6)
    }
    setStep("code");
  }

  async function resend() {
    setBusy(true); setError(null); setResent(false);
    const failed = await sendCode();
    setBusy(false);
    if (failed) setError(failed);
    else setResent(true);
    first.current?.focus();
  }

  async function confirm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code") ?? "").replace(/\s+/g, "");
    setBusy(true); setError(null);
    const { error } = await post("/two-factor/verify-otp", { code });
    setBusy(false);
    if (error) {
      setError(said(error));
      return first.current?.focus();
    }
    password.current = "";
    setStep("done");
    emitAuthEvent("SIGNED_IN"); // her session was replaced by one made with the code: every page asks again
  }

  if (state === "sign-in-again") {
    return (
      <div className="air-mrow">
        <span className="air-lbl">Two-step sign-in</span>
        <span className="flex min-w-0 flex-col items-end gap-2 text-right">
          <span className="text-[13px]/[1.5] text-app-muted">Admin tools need a sign-in with your password and the code we email you, and last 12 hours.</span>
          <Button variant="outline" size="compact" onClick={onSignOut}>Sign out and sign in again</Button>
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
            : <Button variant="outline" size="compact" onClick={() => void sendPasswordLink()} disabled={!email} busy={busy} busyLabel="Sending…">Email me a link</Button>}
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
          <span className="text-[13px]/[1.5] text-app-muted">Admin tools need it: after your password, we email you a code at each sign-in.</span>
          {hasPassword && <Button variant="outline" size="compact" onClick={() => setStep("password")}>Set up</Button>}
        </span>
      </div>
    );
  }
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 border-t border-air-line py-4">
      <h3 id={headingId} className="air-lbl mb-0">Two-step sign-in</h3>
      {step === "password" && (
        <form method="post" onSubmit={start} className="flex flex-col gap-3">
          <Field id="two-step-password" label="Your password" error={error}>
            <PasswordField ref={first} name="password" required autoComplete="current-password" />
          </Field>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" size="compact" busy={busy}>Continue</Button>
            <Button variant="outline" size="compact" onClick={() => { setStep("idle"); setError(null); }}>Cancel</Button>
          </div>
        </form>
      )}
      {step === "code" && (
        <form method="post" onSubmit={confirm} className="flex flex-col gap-3">
          <p aria-live="polite" className="text-[13px]/[1.5]">
            {resent ? "We’ve sent a new code. Use the newest one." : <>We’ve emailed a 6-digit code to {email ?? "your address"}. It works for 10 minutes.</>}
          </p>
          <Field id="two-step-code" label="The 6-digit code from the email" error={error}>
            <Input ref={first} name="code" required inputMode="numeric" pattern="[0-9 ]{6,7}" autoComplete="one-time-code" />
          </Field>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" size="compact" busy={busy}>Turn on</Button>
            <Button variant="outline" size="compact" onClick={() => void resend()} disabled={busy}>Send a new code</Button>
          </div>
        </form>
      )}
      {step === "done" && (
        <div className="flex flex-col items-start gap-3">
          <p aria-live="polite" className="text-[13px] font-medium text-ink">
            Two-step sign-in is on. Each time you sign in with your password, we’ll email you a code.
          </p>
          {/* Only an admin account has this row, and /admin is likely what sent her here (ADM-15). */}
          <ButtonLink to="/admin" size="compact">Go to admin</ButtonLink>
        </div>
      )}
    </section>
  );
}
