import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccountAuth } from "./account-auth";
import { Button, Chapter, DoneNote, Field, FormAlert, Icon, PasswordField, TextLink } from "@/ui";
import { DeleteAccount } from "./DeleteAccount";
import { SignInStep } from "@/features/auth/SignInStep";
import { viewerQuery } from "@/features/members/queries";

/**
 * Account settings, at the page's end: the steps she signs in with, then what we email her and "Delete my account". The
 * address is the one she signs in with (changing it goes through the club: an address links her applications, RSVPs and
 * newsletter, so there is no self-serve change). An admin signs in exactly as a member does: no step of her own, so her
 * password is also what opens the admin pages, and the page says so (owner's decision, 2026-12-21). A declined account
 * sees this too: it is about her account, not her membership.
 */
export function AccountSettings({ email }: { email?: string }) {
  const admin = useQuery(viewerQuery).data?.admin === true;
  return (
    <Chapter
      id="settings" label="Account settings" eyebrow="Account settings" title="How you sign in"
      lede={admin ? "Your email and your password, each time. Your password also opens the admin pages, so keep it to yourself." : "Your email and your password, each time. Keep the password to yourself."}
    >
      <div className="me-signin">
        <p className="me-signin__head"><span className="ui-eyebrow">Your sign-in · 2 of 2 steps set</span><span aria-hidden><i data-on /><i data-on /></span></p>
        <ol className="me-steps">
          <SignInStep n={1} name="Email" title={email ?? "Your address"}>
            <p>Where we send notices and confirmations.</p>
            <TextLink look="tool" to="/contact">Need to change it? Contact us</TextLink>
          </SignInStep>
          <ChangePassword />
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
function ChangePassword() {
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
    return <SignInStep n={2} name="Password" title="Through Google" last><p>You sign in with Google, so there’s no password to change here.</p></SignInStep>;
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
    <SignInStep n={2} name="Password" title={open ? "Change your password" : "Password set"} last>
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
