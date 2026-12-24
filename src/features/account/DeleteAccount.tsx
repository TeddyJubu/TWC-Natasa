import * as React from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccountAuth } from "./account-auth";
import { emitAuthEvent } from "@/app/auth-events";
import { Button, Field, FormAlert, Icon, PasswordField, TextLink } from "@/ui";
import { viewerQuery } from "@/features/members/queries";

// Better Auth's codes (and ours from src/server/auth.server.ts / account-delete.ts) in her words.
const FAILED: Record<string, string> = {
  INVALID_PASSWORD: "That password didn’t match. Try again.",
  PASSWORD_REQUIRED: "Enter your password to delete your account.",
  CREDENTIAL_ACCOUNT_NOT_FOUND: "Enter your password to delete your account.",
  SESSION_EXPIRED: "For your safety, sign out and sign in again, then delete your account within a day.",
  ADMIN_CANNOT_DELETE: "An admin account can’t be deleted from here. Ask another admin.",
};
const GENERIC = "We couldn’t delete your account right now. Please try again in a minute.";

/**
 * "Delete my account" at the foot of Account settings: a confirm step, then her password (a Google-only account
 * has none, so Better Auth wants a sign-in from the last day instead). The server refuses admins and erases
 * everything the app keeps about her (`erasePerson`, src/server/erase-person.ts); the second paragraph names what
 * outlasts it (audit A-22).
 */
export function DeleteAccount() {
  const getAuthClient = useAccountAuth();
  const admin = useQuery(viewerQuery).data?.admin === true;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = React.useState(false);
  // Until listAccounts answers, assume a password account: the field is harmless, its absence is not.
  const [hasPassword, setHasPassword] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const opener = React.useRef<HTMLButtonElement>(null);
  const heading = React.useRef<HTMLHeadingElement>(null);
  const opened = React.useRef(false);

  // The button and the confirm step swap places, so keyboard focus follows: to the step's heading (its warning is
  // read first), and back to the button on Cancel, instead of dropping to the page.
  React.useEffect(() => {
    if (confirming) { opened.current = true; heading.current?.focus(); } else if (opened.current) opener.current?.focus();
  }, [confirming]);

  React.useEffect(() => {
    if (!confirming) return;
    let active = true;
    void getAuthClient()
      .then((auth) => auth.listAccounts())
      .then(({ data }) => { if (active && data) setHasPassword(data.some((a) => a.providerId === "credential")); }, () => {});
    return () => { active = false; };
  }, [confirming, getAuthClient]);

  const row = (act: React.ReactNode) => (
    <section aria-labelledby="account-leave" className="me-band me-band--leave">
      <span aria-hidden className="me-band__mark"><Icon name="trash" /></span>
      <div><p className="me-mono">Delete account</p><h3 id="account-leave">Leave the Collective</h3></div>
      {act}
    </section>
  );
  if (admin) return row(<p className="me-band__note">Admin accounts can’t be deleted from here.</p>);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password") ?? "");
    setBusy(true); setError(null);
    try {
      const { error } = await (await getAuthClient()).deleteUser(hasPassword ? { password } : {});
      if (error) {
        setError(FAILED[error.code ?? ""] ?? GENERIC);
        setBusy(false);
        return;
      }
    } catch {
      setError(GENERIC);
      setBusy(false);
      return;
    }
    await queryClient.cancelQueries();
    queryClient.clear();
    emitAuthEvent("SIGNED_OUT");
    // The account is gone: an unsaved-changes guard on the page has nothing left to keep.
    void navigate({ to: "/", replace: true, ignoreBlocker: true, state: { accountDeleted: true } });
  }

  if (!confirming) return row(<Button ref={opener} variant="danger-quiet" size="compact" onClick={() => setConfirming(true)}>Delete my account</Button>);

  return (
    <div className="me-band me-band--leave me-band--open">
      <DeleteAccountForm heading={heading} hasPassword={hasPassword} busy={busy} error={error} onSubmit={submit} onCancel={() => { setConfirming(false); setError(null); }} />
    </div>
  );
}

/**
 * The confirm step "Delete my account" opens in its place: what goes and what outlasts it, her password (or, for a
 * Google-only account, the fresh sign-in it needs), and the wine button. `heading` takes focus as it opens, so the
 * warning is read first. Drawn alone by the workbench (src/showcase/library/account-settings.tsx).
 */
export function DeleteAccountForm({ heading, hasPassword, busy, error, onSubmit, onCancel }: {
  heading?: React.Ref<HTMLHeadingElement>; hasPassword: boolean; busy: boolean; error: string | null;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void; onCancel: () => void;
}) {
  const headingId = React.useId();
  const errorId = `${headingId}-error`;
  return (
    <form onSubmit={onSubmit} aria-labelledby={headingId} className="flex flex-col gap-3">
      <h3 ref={heading} id={headingId} tabIndex={-1} className="outline-none">Delete your account?</h3>
      <p className="max-w-[58ch] text-[14px]/[1.5] text-ink">
        This deletes your account and everything we keep about you here, for good: your profile and card, your portrait
        and logo, your newsfeed posts, loves and replies, your chat messages, your RSVPs and waitlist places, your membership applications,
        any record imported from the old site, and the messages and form answers sent with your email address. It can’t
        be undone. We also ask our newsletter service to delete you from its list; an issue sent before that lands
        still has its unsubscribe link.
      </p>
      <p className="max-w-[58ch] text-[14px]/[1.5] text-ink">
        If you pay for your membership, it ends now. Nothing you’ve paid, tickets included, is refunded by deleting your
        account: if you’re owed a refund, <TextLink to="/contact">write to us</TextLink> first.
      </p>
      <p className="max-w-[58ch] text-[13px]/[1.5] text-app-muted">
        Some copies outlast it: our backups keep them for up to 30 days, chats with our admin assistant end within 30 days,
        our event booking system keeps its record of the events you signed up for (your upcoming ones changed to “can’t
        go”), and the admins’ log of their own actions keeps an id, never your name or address.
      </p>
      {hasPassword ? (
        <Field label="Your password">
          <PasswordField name="password" required autoComplete="current-password"
            aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} />
        </Field>
      ) : (
        <p className="max-w-[58ch] text-[13px]/[1.5] text-app-muted">You sign in with Google: if that was more than a day ago, sign out and back in first.</p>
      )}
      {error && <FormAlert id={errorId}>{error}</FormAlert>}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="danger" size="compact" busy={busy} busyLabel="Deleting…">Delete my account for good</Button>
        <Button variant="outline" size="compact" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
