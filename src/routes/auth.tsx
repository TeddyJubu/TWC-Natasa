import * as React from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { getAuthClient } from "@/app/auth-client";
import { UNREACHABLE_TEXT, authCall, unreachable } from "@/app/auth-call";
import { emitAuthEvent } from "@/app/auth-events";
import { AuthFrame, authCard, authEyebrow, authH } from "@/app/auth-ui";
import { prefillEmail, readHandoffEmail, readHandoffName } from "@/features/applications/handoff";
import { googleOn } from "@/app/google-sign-in";
import { SecondFactorStep } from "@/features/auth/SecondFactor";
import { signInNext } from "@/app/same-site-path";
import { Button, Field, FormAlert, Input, Notice, PasswordField, TextButton, TextLink } from "@/ui";
import { previewOn } from "@/app/site-preview";
import { viewerQuery } from "@/features/members/queries";
import { Tab, TabList, TabPanels, Tabs } from "@/ui";

type Mode = "signin" | "signup" | "forgot";
const MODES: readonly string[] = ["signin", "signup", "forgot"];
/** The tab's title for each form, and for the two-step code (PUB-3): the URL's mode on the server, the page's own after. */
const TITLES: Record<Mode | "code", string> = {
  signin: "Member Sign In — The Women’s Collective",
  signup: "Create Account — The Women’s Collective",
  forgot: "Reset Password — The Women’s Collective",
  code: "Enter Your Code — The Women’s Collective",
};

export const Route = createFileRoute("/auth")({
  // `/auth?mode=signup` opens Create account and `/auth?mode=forgot` the reset form (e.g. from an expired link);
  // `/auth?reset=done` is where a successful password reset lands, to say so above the sign-in form.
  // `?email=` only prefills the Email field, for the links emailed before they stopped carrying the address (S-18): a
  // string of at most 254 characters, shown nowhere else. `?next=` is the page she was going to (a same-site path,
  // signInNext), where signing in takes her instead of /account (audit A-51, owner's answer to question 23).
  validateSearch: (search: Record<string, unknown>): { mode?: Mode; reset?: "done"; email?: string; next?: string } => {
    const email = prefillEmail(search.email);
    // Every key comes back, undefined when its value is bad: a key left out keeps the raw value (audit A-43).
    return {
      mode: typeof search.mode === "string" && MODES.includes(search.mode) ? (search.mode as Mode) : undefined,
      reset: search.reset === "done" ? ("done" as const) : undefined,
      email: email || undefined,
      next: signInNext(search.next),
    };
  },
  head: ({ match }) => ({
    meta: [
      { title: TITLES[match.search.mode ?? "signin"] },
      { name: "description", content: "Sign in or create your account to manage your Women’s Collective member profile." },
      { property: "og:title", content: TITLES[match.search.mode ?? "signin"] },
      { property: "og:description", content: "Your profile, events, and introductions in one place." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AuthPage,
});

// One message for a wrong email or password, so the form never reveals which emails have accounts. "Not confirmed"
// comes only after the right password, and the per-address ceiling counts every address typed, account or not.
const SIGN_IN_FAILED = "That email or password didn’t match. Try again, or reset your password.";
const NOT_CONFIRMED = "Please confirm your email first. We’ve just sent a new link to your inbox: open it and confirm with your password.";
// The per-account ceiling (TOO_MANY_ATTEMPTS, ceilings.ts) lasts 15 minutes; Better Auth's per-IP limit clears sooner.
const TOO_MANY_TRIES = "Too many tries for now. Please wait 15 minutes and try again, or reset your password.";
const RATE_LIMITED = "Too many tries. Please wait a few minutes and try again.";
// New and existing emails get the same sign-up notice, so the form can't be used to probe for accounts.
const SIGNUP_SENT = "Check your inbox: if this email is new to us, a confirmation link is on its way. Once confirmed, sign in to finish your profile. Already have an account? Sign in, or reset your password.";
// The resend reads the same for every address too (Better Auth answers alike for unknown and verified ones).
const SIGNUP_RESENT = "Sent again: if this email is waiting to be confirmed, a fresh link is on its way.";
const RESET_SENT = "If that email belongs to a member, a reset link is on its way.";
const PASSWORD_CHANGED = "Your password is changed. Sign in with your new one.";
const ALREADY_EXISTS = ["USER_ALREADY_EXISTS", "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL"];
const PASSWORD_RULES = ["PASSWORD_TOO_SHORT", "PASSWORD_TOO_LONG"];

const COPY: Record<Mode, { script: string; title: string; lede: string; submit: string }> = {
  signin: { script: "Members", title: "Log in to your constellation", lede: "", submit: "Log in" }, // the canvas's login()
  signup: { script: "hello, neighbor", title: "Open your member account", lede: "Create your login now; your profile unlocks once the collective approves your application.", submit: "Create account" },
  forgot: { script: "it happens", title: "Reset your password", lede: "We’ll send a link to choose a new password.", submit: "Send reset link" },
};
/** Beside the Password label: the link's own line height, so the field sits as close as under any other label; its 44px
 *  target grows mostly upwards, into the gap above, and stops at the field. */
const forgotLink = "relative min-h-0 text-[13px]/5 after:absolute after:inset-x-0 after:-top-4 after:-bottom-2 after:content-['']";
const TABS = [["signin", "Log in"], ["signup", "Create account"]] as const;

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
type FieldErrors = Partial<Record<"name" | "email" | "password", string>>;

function prefill(id: string, value: string | undefined) {
  const input = document.getElementById(id);
  if (value && input instanceof HTMLInputElement && !input.value) input.value = value;
}

/** The form's own check before anything is sent (PUB-6): one message under each field, as the other public forms do. */
function checkFields(mode: Mode, f: FormData, emailMismatch = false): FieldErrors {
  const errors: FieldErrors = {};
  const name = String(f.get("name") ?? "").trim();
  const email = String(f.get("email") ?? "").trim();
  const password = String(f.get("password") ?? "");
  if (mode === "signup" && !name) errors.name = "Please tell us your name.";
  if (!email) errors.email = "Please enter your email.";
  else if (emailMismatch || !EMAIL.test(email)) errors.email = "Please check your email: it should look like name@example.com.";
  if (mode === "signin" && !password) errors.password = "Please enter your password.";
  if (mode === "signup" && password.length < 8) errors.password = "Please choose a password of at least 8 characters.";
  return errors;
}

/** True when the sign-in guard put her on this history entry (`signedOut`, set in `_authenticated/route.tsx`). */
function sentBySignInGuard(): boolean {
  const state: unknown = window.history.state;
  return !!state && typeof state === "object" && (state as { signedOut?: unknown }).signedOut === true;
}

function AuthPage() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const onward = search.next ?? "/account";
  // In place of /auth, so Back never reopens it (whose check would send her on again). While the PIN is on, a `next`
  // loads from the server: /auth needs no PIN, and the gate must see the page she goes on to (a page drawn in the browser
  // would skip it). Once SITE_PIN is unset it is drawn in the browser like any link.
  // With no `next`, an admin whose session opens the admin pages goes to /admin, everyone else to /account (owner's
  // decision, 2026-12-15); a viewer that can't be read counts as no, and /account is where the second factor is set up.
  const queryClient = useQueryClient();
  const goOn = React.useCallback(async () => {
    if (search.next) return navigate({ href: search.next, replace: true, reloadDocument: previewOn() });
    const admin = await queryClient.fetchQuery({ ...viewerQuery, staleTime: 0 }).then((v) => v.admin === true, () => false);
    return navigate({ to: admin ? "/admin" : "/account", replace: true });
  }, [navigate, queryClient, search.next]);
  const [mode, setModeState] = React.useState<Mode>(search.mode ?? "signin");
  const [busy, setBusy] = React.useState(false);
  // Her password was right and two-step sign-in is on: the code comes next (audit A-23).
  const [secondStep, setSecondStep] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<{ title: string; text: string } | null>(
    search.reset === "done" && (search.mode ?? "signin") === "signin" ? { title: "Password changed", text: PASSWORD_CHANGED } : null,
  );
  // The address a sign-up went to: the filled form gives way to the notice and "Send the link again".
  const [signedUp, setSignedUp] = React.useState<string | null>(null);
  // Bumped by each sent notice, so focus moves to it (on a phone it lands below the fold) even when the words repeat.
  const [sentCount, setSentCount] = React.useState(0);
  const noticeRef = React.useRef<HTMLDivElement>(null);
  const sent = (text: string) => {
    setNotice({ title: "Almost there", text });
    setSentCount((n) => n + 1);
  };
  React.useEffect(() => {
    if (!sentCount) return;
    noticeRef.current?.focus({ preventScroll: true });
    noticeRef.current?.scrollIntoView?.({ block: "center" });
  }, [sentCount]);
  // Bumped by each failure, so focus moves to its message: the submit button she pressed was disabled while it was out,
  // which drops focus to the page, and the same words twice still need announcing where she is.
  const [failures, setFailures] = React.useState(0);
  const errorRef = React.useRef<HTMLParagraphElement>(null);
  const fail = (text: string) => {
    setError(text);
    setFailures((n) => n + 1);
  };
  React.useEffect(() => {
    if (failures) errorRef.current?.focus({ preventScroll: true });
  }, [failures]);
  const [fieldErrors, setFieldErrors] = React.useState<FieldErrors>({});
  // Bumped by each submit the form's own check stopped: once the messages are in the page, focus goes to the first field
  // in error, taken off and put back when she is already on it, so its label, error and invalid state are read again.
  const [checks, setChecks] = React.useState(0);
  React.useEffect(() => {
    if (!checks) return;
    const first = (["name", "email", "password"] as const).find((k) => fieldErrors[k]);
    const input = first && document.getElementById(first);
    if (!input) return;
    if (document.activeElement === input) input.blur();
    input.focus();
  }, [checks, fieldErrors]);
  React.useEffect(() => {
    document.title = TITLES[secondStep ? "code" : mode];
  }, [mode, secondStep]);
  const setMode = (next: Mode) => {
    setModeState(next);
    setFieldErrors({});
    setError(null);
    setNotice(null);
    setSignedUp(null);
  };

  // A prefill only (an older email's ?email=, or the address and name handed on from /join/thanks): fills an empty
  // field after hydration, so the server's HTML matches, and never overwrites what she has typed. The name field is
  // there only on Create account, so it is filled when that form is showing.
  React.useEffect(() => prefill("email", search.email ?? readHandoffEmail()), [search.email]);
  React.useEffect(() => { if (mode === "signup") prefill("name", readHandoffName()); }, [mode]);
  // Forgot password? and Back to log in unmount themselves: hand focus to the Email field so keyboard and screen-reader users keep their place.
  const switchTo = (next: Mode) => {
    setMode(next);
    requestAnimationFrame(() => document.getElementById("email")?.focus());
  };

  // Already signed in (e.g. back from Google, or a second visit): straight to the account. Never when /account's guard
  // sent her here: the server found no session, whatever this browser's copy says, and sending her back would loop.
  React.useEffect(() => {
    if (sentBySignInGuard()) return;
    let active = true;
    void getAuthClient()
      .then((auth) => auth.getSession())
      .then(({ data }) => { if (active && data) void goOn(); }, () => {});
    return () => { active = false; };
  }, [goOn]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email") ?? "").trim();
    const password = String(f.get("password") ?? "");
    // The browser's own reading of the address too (typeMismatch), so noValidate lets through nothing it used to stop.
    const emailInput = e.currentTarget.elements.namedItem("email");
    const invalid = checkFields(mode, f, emailInput instanceof HTMLInputElement && emailInput.validity.typeMismatch);
    setFieldErrors(invalid);
    if (Object.keys(invalid).length) {
      setError(null); setNotice(null);
      setChecks((n) => n + 1);
      return;
    }
    setBusy(true); setError(null); setNotice(null);
    if (mode === "signin") {
      const { data, error } = await authCall((auth) => auth.signIn.email({ email, password }));
      if (unreachable(error)) fail(UNREACHABLE_TEXT);
      else if (error?.code === "EMAIL_NOT_VERIFIED") fail(NOT_CONFIRMED);
      else if (error?.status === 429) fail(error.code === "TOO_MANY_ATTEMPTS" ? TOO_MANY_TRIES : RATE_LIMITED);
      else if (error) fail(SIGN_IN_FAILED);
      // Two-step sign-in is on: no session yet, until the code (audit A-23).
      else if ((data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) setSecondStep(true);
      else {
        emitAuthEvent("SIGNED_IN");
        void goOn();
      }
    } else if (mode === "signup") {
      // The emailed link lands on /verified whatever this says (auth.server.ts); kept in step for clarity.
      const { error } = await authCall((auth) => auth.signUp.email({ email, password, name: String(f.get("name") ?? ""), callbackURL: "/verified" }));
      // An existing email gets the same notice as a new one: no account disclosure.
      if (unreachable(error)) fail(UNREACHABLE_TEXT);
      else if (!error || ALREADY_EXISTS.includes(error.code ?? "")) {
        setSignedUp(email);
        sent(SIGNUP_SENT);
      }
      else if (PASSWORD_RULES.includes(error.code ?? "")) fail(error.message ?? "Please choose a password of 8 to 128 characters."); // the password rule, nothing about the email
      else fail("We couldn’t create your account right now. Please try again in a minute.");
    } else {
      const { error } = await authCall((auth) => auth.requestPasswordReset({ email, redirectTo: "/reset-password" }));
      // Rate limits are per address, so reporting one would confirm the account exists.
      if (unreachable(error)) fail(UNREACHABLE_TEXT);
      else if (!error || error.status === 429) sent(RESET_SENT);
      else fail("We couldn’t send a link right now. Please try again in a minute.");
    }
    setBusy(false);
  }

  // Better Auth answers an unknown or already-verified address like a real one and limits sends per IP, so every
  // outcome but a failure reads the same.
  async function resend() {
    if (!signedUp) return;
    setBusy(true); setError(null);
    const { error } = await authCall((auth) => auth.sendVerificationEmail({ email: signedUp, callbackURL: "/verified" }));
    if (unreachable(error)) fail(UNREACHABLE_TEXT);
    else if (!error || error.status === 429) sent(SIGNUP_RESENT);
    else fail("We couldn’t send a link right now. Please try again in a minute.");
    setBusy(false);
  }

  async function google() {
    setError(null);
    const { error } = await authCall((auth) => auth.signIn.social({ provider: "google", callbackURL: onward, errorCallbackURL: search.next ? `/auth?next=${encodeURIComponent(search.next)}` : "/auth" }));
    if (unreachable(error)) fail(UNREACHABLE_TEXT);
    else if (error) fail("Google sign-in didn’t work. Please try again.");
  }

  const copy = COPY[mode];
  const showTabs = mode !== "forgot";
  const errorId = error ? "auth-error" : undefined;
  // Each field's own complaint sits under it and the first takes the focus, so no line is announced twice.
  const field = (id: keyof FieldErrors, label: string, control: React.ReactElement<React.ComponentProps<"input">>, extra?: React.ReactNode, hint?: string) => {
    const own = fieldErrors[id];
    return (
      <Field id={id} label={label} aside={extra} hint={hint} error={own} announce={false}>
        {React.cloneElement(control, { name: id, required: true, "aria-invalid": own || (error && error !== UNREACHABLE_TEXT) ? true : undefined, "aria-describedby": errorId })}
      </Field>
    );
  };

  if (secondStep) {
    return (
      <AuthFrame>
        <div className={authCard}>
          <div className="flex flex-col gap-3 pt-2">
            <p className={authEyebrow}>two-step sign-in</p>
            <h1 className={authH}>Enter your code</h1>
          </div>
          <SecondFactorStep
            onSignedIn={() => { emitAuthEvent("SIGNED_IN"); void goOn(); }}
            onRestart={() => { setSecondStep(false); setError(null); }}
          />
        </div>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame>
      <div className={authCard}>
        {showTabs && (
          <Tabs value={mode} onChange={setMode}>
            <TabList label="Log in or create an account" look="outline">
              {TABS.map(([m, label]) => <Tab key={m} value={m} id={`tab-${m}`} controls="auth-panel">{label}</Tab>)}
            </TabList>
          </Tabs>
        )}

        <TabPanels on={mode}>
        <div id="auth-panel" role={showTabs ? "tabpanel" : undefined} aria-labelledby={showTabs ? `tab-${mode}` : undefined} className="flex flex-col gap-[18px]">
          <div className="flex flex-col gap-3 pt-2">
            <p className={authEyebrow}>{copy.script}</p>
            <h1 className={authH}>{mode === "signin" ? <>Log in to your <i>constellation</i></> : copy.title}</h1>
          </div>
          {copy.lede && <p className="twc-lede">{copy.lede}</p>}

          {/* Off unless the build turns it on and the server has GOOGLE_CLIENT_ID/SECRET: a dead button is worse than none. */}
          {showTabs && import.meta.env.VITE_GOOGLE_AUTH === "true" && googleOn() && (
            <>
              <Button variant="outline" onClick={google} className="w-full">
                <svg aria-hidden viewBox="0 0 24 24" className="size-[18px]"><path fill="currentColor" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3ZM12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22Zm-5.6-8c-.2-.6-.3-1.3-.3-2s.1-1.4.3-2V7.4H3.1a10 10 0 0 0 0 9.2L6.4 14ZM12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A10 10 0 0 0 3.1 7.4L6.4 10C7.2 7.7 9.4 6 12 6Z" /></svg>
                Continue with Google
              </Button>
              <div className="flex items-center gap-3 text-[13px] text-sb-muted"><span className="h-px flex-1 bg-sb-ink/25" />or with email<span className="h-px flex-1 bg-sb-ink/25" /></div>
            </>
          )}

          <form method="post" onSubmit={submit} noValidate className="twc-form flex flex-col gap-[18px]">
            {!signedUp && (
              <>
                {mode === "signup" && field("name", "Full name", <Input autoComplete="name" maxLength={120} />)}
                {field("email", "Email", <Input type="email" autoComplete="email" />)}
                {mode !== "forgot" && field(
                  "password", "Password",
                  <PasswordField minLength={8} autoComplete={mode === "signup" ? "new-password" : "current-password"} />,
                  mode === "signin" ? <TextButton onClick={() => switchTo("forgot")} className={forgotLink}>Forgot password?</TextButton> : undefined,
                  mode === "signup" ? "At least 8 characters." : undefined,
                )}
              </>
            )}
            {error && <FormAlert ref={errorRef} id="auth-error" tabIndex={-1} className="outline-none">{error}</FormAlert>}
            {notice && (
              <Notice ref={noticeRef} tabIndex={-1} tone="ok" titleAs="h2" title={notice.title} className="scroll-mt-6 outline-none">
                <p className="text-[15px]">{notice.text}</p>
              </Notice>
            )}
            {signedUp ? (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-3 max-sm:flex-col max-sm:items-stretch">
                <Button variant="outline" onClick={() => void resend()} busy={busy} busyLabel="Sending…">Send the link again</Button>
                <TextButton onClick={() => switchTo("signup")} className="text-sm max-sm:self-center">Use a different email</TextButton>
              </div>
            ) : (
              <Button type="submit" busy={busy} className="mt-1 sm:self-start">{copy.submit}</Button>
            )}
          </form>

          {/* Each is 44px of real height: grown only by twc-hit, the two 20px lines 8px apart would overlap their reach */}
          <p className="flex flex-col items-center gap-2 text-center text-sm">
            {mode === "forgot" && <TextButton onClick={() => switchTo("signin")} className="inline-flex min-h-11 items-center">Back to log in</TextButton>}
            <TextLink to="/join" className="inline-flex min-h-11 items-center">Not a member yet? Apply</TextLink>
          </p>
        </div>
        </TabPanels>
      </div>
    </AuthFrame>
  );
}
