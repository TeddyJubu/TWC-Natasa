import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccountAuth } from "./account-auth";
import { Button, Chapter, DoneNote, Field, FormAlert, Icon, Notice, PasswordField, TextAnchor, TextLink } from "@/ui";
import { DeleteAccount } from "./DeleteAccount";
import { useSignOut } from "@/app/layout/sign-out";
import { TwoStepSettings } from "@/features/auth/SecondFactor";
import { SignInStep } from "@/features/auth/SignInStep";
import { viewerQuery } from "@/features/members/queries";

/**
 * Why admin pages sent an admin here (ADM-2): they need two-step sign-in, or a fresh one. /account says it once, at its
 * top for an admin with no membership (a member reads it under This week), and leads to the steps, which are the third step of Account settings.
 */
export function AdminProofNotice({ state, className }: { state: "set-up" | "sign-in-again"; className?: string }) {
  return (
    <Notice icon="shield-check" className={className} action={<TextAnchor look="tool" href="#settings">Go to Account settings</TextAnchor>}>
      {state === "set-up" ? "Admin pages need two-step sign-in. Set it up below." : "Admin pages need a sign-in with your password and the code we email you. Sign in again below."}
    </Notice>
  );
}

/**
 * Account settings, at the page's end: the steps she signs in with, then what we email her and "Delete my account". The
 * address is the one she signs in with (changing it goes through the club: an address links her applications, RSVPs and
 * newsletter, so there is no self-serve change). An account with the admin role has a third step, two-step sign-in, which
 * the admin pages need (audit A-23). A declined account sees this too: it is about her account, not her membership.
 */
export function AccountSettings({ email }: { email?: string }) {
  const secondFactor = useQuery(viewerQuery).data?.secondFactor;
  const { signOut, error: signOutError } = useSignOut();
  const steps = secondFactor ? 3 : 2;
  const set = secondFactor && secondFactor !== "on" ? 2 : steps;
  return (
    <Chapter
      id="settings" label="Account settings" eyebrow="Account settings" title="How you sign in"
      lede={!secondFactor ? "Your email and your password, each time. Keep the password to yourself." : `Every sign-in goes email, password, then a code.${set < steps ? " Your last step is still open." : ""}`}
    >
      <div className="me-signin">
        <p className="me-signin__head"><span className="ui-eyebrow">Your sign-in · {set} of {steps} steps set</span><span aria-hidden>{Array.from({ length: steps }, (_, i) => <i key={i} data-on={i < set || undefined} />)}</span></p>
        <ol className="me-steps" data-steps={steps}>
          <SignInStep n={1} name="Email" state="set" title={email ?? "Your address"}>
            <p>Where we send codes and notices.</p>
            <TextLink look="tool" to="/contact">Need to change it? Contact us</TextLink>
          </SignInStep>
          <ChangePassword last={!secondFactor} />
          {secondFactor && <TwoStepSettings state={secondFactor} email={email} onSignOut={() => void signOut()} signOutError={signOutError} />}
          {secondFactor && (secondFactor === "on"
            ? <SignInStep name="Admin pages" state="set" title="Open" last><p>They stay open for 12 hours after a sign-in.</p><TextLink look="tool" to="/admin">Open the admin pages</TextLink></SignInStep>
            : <SignInStep name="Admin pages" state="locked" title="Locked" last><p>Admin pages need two-step sign-in. They open once step 3 is {secondFactor === "set-up" ? "set" : "done"}.</p></SignInStep>)}
        </ol>
      </div>
      <div className="me-bands">
        <section aria-labelledby="account-notify" className="me-band me-band--stone">
          <span aria-hidden className="me-band__mark"><Icon name="bell" /></span>
          <div><p className="me-mono">Notifications</p><h3 id="account-notify">What we email you</h3></div>
          <TextLink look="tool" to="/account/notifications">Notification settings <span aria-hidden>→</span></TextLink>
        </section>
        <DeleteAccount />
      </div>
    </Chapter>
  );
}

// Better Auth's codes (src/server/auth.server.ts) in her words.
const FAILED: Record<string, string> = {
  INVALID_PASSWORD: "That current password didn’t match. Try again.",
  PASSWORD_TOO_SHORT: "Your new password needs at least 8 characters.",
  PASSWORD_TOO_LONG: "That new password is too long. Try a shorter one.",
};
const GOOGLE = "You sign in with Google, so there’s no password to change here.";
const TOO_MANY = "Too many tries. Wait ten minutes, then try again.";
const GENERIC = "We couldn’t change your password right now. Please try again in a minute.";

/**
 * "Change password": her current password and a new one (Better Auth's changePassword, which checks the current one
 * and signs her other devices out). A Google-only account has no password, so it says so instead.
 */
function ChangePassword({ last }: { last: boolean }) {
  const getAuthClient = useAccountAuth();
  // Until listAccounts answers, assume a password account: the button is harmless, the server refuses otherwise.
  const [hasPassword, setHasPassword] = React.useState(true);
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);
  const opener = React.useRef<HTMLButtonElement>(null);
  const first = React.useRef<HTMLInputElement>(null);
  const opened = React.useRef(false);

  React.useEffect(() => {
    let active = true;
    void getAuthClient()
      .then((auth) => auth.listAccounts())
      .then(({ data }) => { if (active && data) setHasPassword(data.some((a) => a.providerId === "credential")); }, () => {});
    return () => { active = false; };
  }, [getAuthClient]);

  // The button and the form swap places, so keyboard focus follows: into the first field, and back on Cancel or done.
  React.useEffect(() => {
    if (open) { opened.current = true; first.current?.focus(); } else if (opened.current) opener.current?.focus();
  }, [open]);

  if (!hasPassword) {
    return <SignInStep n={2} name="Password" state="set" title="Through Google" last={last}><p>You sign in with Google, so there’s no password to change here.</p></SignInStep>;
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const currentPassword = String(form.get("currentPassword") ?? "");
    const newPassword = String(form.get("newPassword") ?? "");
    setBusy(true); setError(null);
    try {
      const { error } = await (await getAuthClient()).changePassword({ currentPassword, newPassword, revokeOtherSessions: true });
      if (error) {
        if (error.code === "CREDENTIAL_ACCOUNT_NOT_FOUND") setHasPassword(false);
        setError(error.status === 429 ? TOO_MANY : error.code === "CREDENTIAL_ACCOUNT_NOT_FOUND" ? GOOGLE : FAILED[error.code ?? ""] ?? GENERIC);
        return;
      }
    } catch {
      setError(GENERIC);
      return;
    } finally {
      setBusy(false);
    }
    setDone(true);
    setOpen(false);
  }

  return (
    <SignInStep n={2} name="Password" state="set" title={open ? "Change your password" : "Password set"} last={last}>
      {open ? (
        <PasswordForm first={first} busy={busy} error={error} onSubmit={submit} onCancel={() => { setOpen(false); setError(null); }} />
      ) : (
        <>
          <p>You enter it first, every time.</p>
          <Button ref={opener} variant="outline" size="compact" onClick={() => { setDone(false); setOpen(true); }}>Change password</Button>
        </>
      )}
      {/* On the page before it speaks, so it is announced; it takes no room until then. */}
      <DoneNote show={done}>Password changed. Your other devices are signed out.</DoneNote>
    </SignInStep>
  );
}

/**
 * The form "Change password" opens in its step: her current password, a new one, and what went wrong, over the buttons.
 * `first` takes focus as it opens. Drawn alone by the workbench (src/showcase/library/account-settings.tsx).
 */
export function PasswordForm({ first, busy, error, onSubmit, onCancel }: {
  first?: React.Ref<HTMLInputElement>; busy: boolean; error: string | null; onSubmit: (e: React.FormEvent<HTMLFormElement>) => void; onCancel: () => void;
}) {
  const errorId = `${React.useId()}-error`;
  return (
    <form onSubmit={onSubmit} aria-label="Change your password" className="flex flex-col gap-3">
      <Field label="Current password">
        <PasswordField
          ref={first} name="currentPassword" required autoComplete="current-password"
          aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined}
        />
      </Field>
      <Field label="New password" hint="At least 8 characters. Changing it signs you out on your other devices.">
        <PasswordField name="newPassword" required minLength={8} maxLength={128} autoComplete="new-password" />
      </Field>
      {error && <FormAlert id={errorId}>{error}</FormAlert>}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" size="compact" busy={busy} busyLabel="Changing…">Change password</Button>
        <Button variant="outline" size="compact" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
