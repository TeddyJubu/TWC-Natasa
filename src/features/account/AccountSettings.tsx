import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccountAuth } from "./account-auth";
import { Button, DoneNote, Field, FormAlert, Notice, PasswordField, Section, TextAnchor, TextLink } from "@/ui";
import { DeleteAccount } from "./DeleteAccount";
import { useSignOut } from "@/app/layout/sign-out";
import { TwoStepSettings } from "@/features/auth/SecondFactor";
import { viewerQuery } from "@/features/members/queries";

/**
 * Why admin pages sent an admin here (ADM-2): they need two-step sign-in, or a fresh one. /account says it once, right
 * under her head, and leads to the steps, which are the Two-step sign-in row of Account settings.
 */
export function AdminProofNotice({ state, className }: { state: "set-up" | "sign-in-again"; className?: string }) {
  return (
    <Notice icon="shield-check" className={className} action={<TextAnchor look="tool" href="#settings">Go to Account settings</TextAnchor>}>
      {state === "set-up" ? "Admin pages need two-step sign-in. Set it up below." : "Admin pages need a sign-in with your password and the code we email you. Sign in again below."}
    </Notice>
  );
}

/**
 * Account settings, near the page's end: the email she signs in with (changing it goes through the club: an address
 * links her applications, RSVPs and newsletter, so there is no self-serve change), her password, and "Delete my
 * account". A declined account sees this card too: it is about her account, not her membership.
 */
export function AccountSettings({ email }: { email?: string }) {
  // Admin accounts only: two-step sign-in, which admin tools need (audit A-23).
  const secondFactor = useQuery(viewerQuery).data?.secondFactor;
  const { signOut, error: signOutError } = useSignOut();
  return (
    <Section id="settings" title="Account settings" subtitle="How you sign in, and your account">
      {/* Each label stays near its action: the rows end at 720px, not at the window's edge (ACC-12). */}
      <div className="air-rule max-w-3xl">
        {email && (
          <div className="air-mrow">
            <span className="air-lbl">Email</span>
            <span className="flex min-w-0 flex-col items-end gap-1 text-right">
              <span className="break-all">{email}</span>
              <TextLink look="tool" to="/contact">Need to change it? Contact us</TextLink>
            </span>
          </div>
        )}
        <div className="air-mrow">
          <span className="air-lbl">Notifications</span>
          <TextLink look="tool" to="/account/notifications">Notification settings</TextLink>
        </div>
        <ChangePassword />
        {secondFactor && <TwoStepSettings state={secondFactor} email={email} onSignOut={() => void signOut()} signOutError={signOutError} />}
        <DeleteAccount />
      </div>
    </Section>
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
    return (
      <div className="air-mrow">
        <span className="air-lbl">Password</span>
        <span className="text-[13px] font-medium text-app-muted">You sign in with Google</span>
      </div>
    );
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
    <>
      {open ? (
        <PasswordForm first={first} busy={busy} error={error} onSubmit={submit} onCancel={() => { setOpen(false); setError(null); }} />
      ) : (
        <div className="air-mrow">
          <span className="air-lbl">Password</span>
          <Button ref={opener} variant="outline" size="compact" onClick={() => { setDone(false); setOpen(true); }}>Change password</Button>
        </div>
      )}
      {/* On the page before it speaks, so it is announced; it takes no room until then. */}
      <DoneNote show={done} className="pb-3">Password changed. Your other devices are signed out.</DoneNote>
    </>
  );
}

/**
 * The form "Change password" opens in its row: her current password, a new one, and what went wrong, over the buttons.
 * `first` takes focus as it opens. Drawn alone by the workbench (src/showcase/library/account-settings.tsx).
 */
export function PasswordForm({ first, busy, error, onSubmit, onCancel }: {
  first?: React.Ref<HTMLInputElement>; busy: boolean; error: string | null; onSubmit: (e: React.FormEvent<HTMLFormElement>) => void; onCancel: () => void;
}) {
  const headingId = React.useId();
  const errorId = `${headingId}-error`;
  return (
    <form onSubmit={onSubmit} aria-labelledby={headingId} className="flex flex-col gap-3 border-t border-air-line py-4">
      <h3 id={headingId} className="air-lbl mb-1 font-semibold text-ink">Change your password</h3>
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
