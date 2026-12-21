// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { rememberPreview } from "@/app/site-preview";
import { rememberGoogle } from "@/app/google-sign-in";

const auth = vi.hoisted(() => ({
  getSession: vi.fn(),
  signIn: { email: vi.fn(), social: vi.fn() },
  signUp: { email: vi.fn() },
  requestPasswordReset: vi.fn(),
  sendVerificationEmail: vi.fn(),
  $fetch: vi.fn(),
}));
const emitted = vi.hoisted(() => [] as string[]);
vi.mock("@/app/auth-client", () => ({ getAuthClient: async () => auth }));
vi.mock("@/app/auth-events", async (orig) => ({ ...(await orig<object>()), emitAuthEvent: (e: string) => emitted.push(e) }));
const navigate = vi.hoisted(() => vi.fn());
// Who she is once signed in: an admin whose session passed two-step sign-in opens /admin (owner's decision, 2026-12-15).
const viewer = vi.hoisted(() => ({ admin: false, fail: false }));
vi.mock("@/features/auth/fns", () => ({
  sessionFn: async () => null,
  viewerFn: async () => {
    if (viewer.fail) throw new Error("offline");
    return { signedIn: true, member: !viewer.admin, admin: viewer.admin, declined: false };
  },
}));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useNavigate: () => navigate }));

import { Route } from "@/routes/auth";

const Page = Route.options.component as React.ComponentType;
const search = vi.spyOn(Route, "useSearch");

beforeEach(() => {
  search.mockReturnValue({});
  viewer.admin = false;
  viewer.fail = false;
  auth.getSession.mockResolvedValue({ data: null, error: null });
  emitted.length = 0;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  rememberGoogle(undefined);
});

const fill = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));

/** authCall logs a call that got no answer; this test expects one, so it keeps the console quiet for itself only. */
const quietWarn = () => { const spy = vi.spyOn(console, "warn").mockImplementation(() => {}); onTestFinished(() => spy.mockRestore()); };

describe("/auth Google sign-in", () => {
  const googleButton = () => screen.queryByRole("button", { name: /continue with google/i });
  // The server says it has GOOGLE_CLIENT_ID/SECRET (src/app/google-sign-in.ts); each test below that wants it off says so.
  beforeEach(() => rememberGoogle(true));

  it.each([undefined, "", "false", "1", "TRUE"])("is hidden unless VITE_GOOGLE_AUTH is exactly \"true\" (%s)", (value) => {
    vi.stubEnv("VITE_GOOGLE_AUTH", value as string);
    renderWithQueries(<Page />);
    expect(googleButton()).toBeNull();
    expect(screen.queryByText(/or with email/i)).toBeNull();
    expect(screen.getByLabelText(/email/i)).toBeTruthy();
  });

  it.each([false, undefined])("is hidden when the server can't sign in with Google, whatever the build says (PUB-10; %s)", (server) => {
    vi.stubEnv("VITE_GOOGLE_AUTH", "true");
    rememberGoogle(server);
    renderWithQueries(<Page />);
    expect(googleButton()).toBeNull();
    expect(screen.queryByText(/or with email/i)).toBeNull();
  });

  it("when on, signs in with Google through Better Auth, landing on /account (errors back on /auth)", async () => {
    vi.stubEnv("VITE_GOOGLE_AUTH", "true");
    auth.signIn.social.mockResolvedValue({ data: {}, error: null });
    renderWithQueries(<Page />);
    fireEvent.click(googleButton()!);
    await vi.waitFor(() => expect(auth.signIn.social).toHaveBeenCalledWith({ provider: "google", callbackURL: "/account", errorCallbackURL: "/auth" }));
  });

  it("when on, comes back from Google to the page she was going to, and to the form with it on an error", async () => {
    vi.stubEnv("VITE_GOOGLE_AUTH", "true");
    search.mockReturnValue({ next: "/feed" });
    auth.signIn.social.mockResolvedValue({ data: {}, error: null });
    renderWithQueries(<Page />);
    fireEvent.click(googleButton()!);
    await vi.waitFor(() => expect(auth.signIn.social).toHaveBeenCalledWith({ provider: "google", callbackURL: "/feed", errorCallbackURL: "/auth?next=%2Ffeed" }));
  });

  it("when on, shows an OAuth error as an alert", async () => {
    vi.stubEnv("VITE_GOOGLE_AUTH", "true");
    auth.signIn.social.mockResolvedValue({ data: null, error: { message: "provider is not enabled", status: 404 } });
    renderWithQueries(<Page />);
    fireEvent.click(googleButton()!);
    expect((await screen.findByRole("alert")).textContent).toMatch(/google sign-in didn’t work/i);
  });
});

describe("/auth", () => {
  it.each(["Invalid email or password", "Email not verified"])(
    "uses one generic sign-in failure message (%s)",
    async (raw) => {
      auth.signIn.email.mockResolvedValue({ data: null, error: { message: raw, status: 401 } });
      renderWithQueries(<Page />);
      fill(/email/i, "a@x.test");
      fill(/^password/i, "wrongpass");
      submit(/^log in$/i);
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toMatch(/email or password didn’t match/i);
      expect(alert.textContent).not.toContain(raw);
    },
  );

  it("moves focus to the message after a failed sign-in, each time, so a keyboard user is never left on the page", async () => {
    auth.signIn.email.mockResolvedValue({ data: null, error: { message: "Invalid email or password", status: 401 } });
    renderWithQueries(<Page />);
    fill(/email/i, "a@x.test");
    fill(/^password/i, "wrongpass");
    const button = screen.getByRole("button", { name: /^log in$/i });
    button.focus();
    fireEvent.submit(button.closest("form")!);
    const alert = await screen.findByRole("alert");
    await vi.waitFor(() => expect(document.activeElement).toBe(alert));
    button.focus();
    fireEvent.submit(button.closest("form")!);
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("alert")));
    expect(auth.signIn.email).toHaveBeenCalledTimes(2);
  });

  // Audit A-51, the owner's answer to question 23: two failures get their own sentence. "Not confirmed" is answered only
  // after the right password (Better Auth's 403, which sends a new link); "too many" is the per-address ceiling or the
  // per-IP limit (429), counted for every address typed, so neither tells a stranger which emails have accounts.
  it.each([
    ["an unconfirmed address (the right password)", { status: 403, code: "EMAIL_NOT_VERIFIED", message: "Email not verified" }, /confirm your email first\. We’ve just sent a new link/],
    ["any other refusal (a 403 that isn't about the address)", { status: 403, code: "INVALID_ORIGIN", message: "Invalid origin" }, /didn’t match/],
    ["too many wrong passwords for the address", { status: 429, code: "TOO_MANY_ATTEMPTS", message: "Too many wrong passwords for this account." }, /too many tries for now\. Please wait 15 minutes/i],
    // Better Auth's per-IP limit clears in minutes: never the account ceiling's 15 (PUB-12).
    ["too many sign-ins from one place", { status: 429, message: "Too many requests. Please try again later." }, /^Too many tries\. Please wait a few minutes and try again\.$/],
  ])("says the right thing for %s", async (_label, error, sentence) => {
    auth.signIn.email.mockResolvedValue({ data: null, error });
    renderWithQueries(<Page />);
    fill(/email/i, "a@x.test");
    fill(/^password/i, "rightpass");
    submit(/^log in$/i);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(sentence);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("signs in and goes on to the page she was going to, given as ?next= (A-51)", async () => {
    search.mockReturnValue({ next: "/events/supper?business=x" });
    auth.signIn.email.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
    renderWithQueries(<Page />);
    fill(/email/i, "a@x.test");
    fill(/^password/i, "rightpass");
    submit(/^log in$/i);
    // From the server, so the PIN gate sees it, and in place of /auth, so Back never reopens it.
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith({ href: "/events/supper?business=x", replace: true, reloadDocument: true }));
  });

  it("once the PIN is off (SITE_PIN unset), goes on to ?next= in the browser, with no full page load", async () => {
    rememberPreview(false);
    try {
      search.mockReturnValue({ next: "/events/supper" });
      auth.signIn.email.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
      renderWithQueries(<Page />);
      fill(/email/i, "a@x.test");
      fill(/^password/i, "rightpass");
      submit(/^log in$/i);
      await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith({ href: "/events/supper", replace: true, reloadDocument: false }));
    } finally {
      rememberPreview(undefined);
    }
  });

  it.each([
    ["//evil.test/x", undefined], ["/\\evil.test", undefined], ["https://evil.test", undefined], [" /account", undefined], ["/auth", undefined],
    ["/AUTH?mode=signup", undefined], ["/api/auth/sign-out", undefined], ["/_serverFn/abc", undefined], [`/${"x".repeat(2000)}`, undefined],
    ["/feed", "/feed"], ["/events/supper#rsvp", "/events/supper#rsvp"], ["/authors", "/authors"],
  ])("takes ?next=%s only as a same-site page: %s", (next, kept) => {
    const validate = Route.options.validateSearch as (raw: Record<string, unknown>) => { next?: string };
    expect(validate({ next }).next).toBe(kept);
  });

  it("signs in, announces it to the app and opens /account", async () => {
    auth.signIn.email.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
    renderWithQueries(<Page />);
    fill(/email/i, "a@x.test");
    fill(/^password/i, "rightpass");
    submit(/^log in$/i);
    await vi.waitFor(() => expect(emitted).toEqual(["SIGNED_IN"]));
    expect(auth.signIn.email).toHaveBeenCalledWith({ email: "a@x.test", password: "rightpass" });
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/account", replace: true }));
  });

  it("opens /admin for an admin whose sign-in opens the admin pages, and /account when who she is can't be read", async () => {
    auth.signIn.email.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
    viewer.admin = true;
    renderWithQueries(<Page />);
    fill(/email/i, "a@x.test");
    fill(/^password/i, "rightpass");
    submit(/^log in$/i);
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/admin", replace: true }));
    cleanup();
    navigate.mockClear();
    viewer.fail = true;
    renderWithQueries(<Page />);
    fill(/email/i, "a@x.test");
    fill(/^password/i, "rightpass");
    submit(/^log in$/i);
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/account", replace: true }));
  });

  // Audit A-50: Better Auth's client rejects when the request never gets an answer (offline, or its chunk is gone
  // after a deploy). Every call gives the button back and says so, never the sign-in failure's words.
  it.each([
    ["log in", /^log in$/i, () => auth.signIn.email, "signin"],
    ["create account", /^create account$/i, () => auth.signUp.email, "signup"],
    ["send reset link", /send reset link/i, () => auth.requestPasswordReset, "forgot"],
  ] as const)("a call that gets no answer (%s) gives the button back and says it couldn't reach the server", async (_, button, fn, mode) => {
    fn().mockRejectedValue(new TypeError("Failed to fetch"));
    quietWarn();
    search.mockReturnValue(mode === "signup" ? { mode: "signup" } : {});
    renderWithQueries(<Page />);
    if (mode === "forgot") fireEvent.click(screen.getByRole("button", { name: /forgot password/i }));
    if (mode === "signup") fill(/name/i, "Rosa Diaz");
    fill(/email/i, "a@x.test");
    if (mode !== "forgot") fill(/^password/i, "pass-word-1");
    submit(button);
    expect((await screen.findByRole("alert")).textContent).toMatch(/couldn’t reach the server/);
    const again = screen.getByRole("button", { name: button });
    expect(again.hasAttribute("disabled")).toBe(false);
    expect(again.getAttribute("aria-busy")).toBeNull();
    // The connection failed, not her answers: no field is marked invalid.
    expect(screen.getByLabelText(/email/i).getAttribute("aria-invalid")).toBeNull();
  });

  it("Google that gets no answer says it couldn't reach the server", async () => {
    vi.stubEnv("VITE_GOOGLE_AUTH", "true");
    rememberGoogle(true);
    quietWarn();
    auth.signIn.social.mockRejectedValue(new TypeError("Failed to fetch"));
    renderWithQueries(<Page />);
    fireEvent.click(screen.getByRole("button", { name: /continue with google/i }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/couldn’t reach the server/);
  });

  it("clears the error when switching to forgot-password mode", async () => {
    auth.signIn.email.mockResolvedValue({ data: null, error: { message: "Invalid email or password", status: 401 } });
    renderWithQueries(<Page />);
    fill(/email/i, "a@x.test");
    fill(/^password/i, "wrongpass");
    submit(/^log in$/i);
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: /forgot password/i }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("clears the notice when going back to sign in", async () => {
    auth.requestPasswordReset.mockResolvedValue({ data: { status: true }, error: null });
    search.mockReturnValue({ mode: "forgot" });
    renderWithQueries(<Page />);
    fill(/email/i, "a@x.test");
    submit(/send reset link/i);
    await screen.findByText(/reset link is on its way/i);
    fireEvent.click(screen.getByRole("button", { name: /back to log in/i }));
    expect(screen.queryByText(/reset link is on its way/i)).toBeNull();
  });

  it("forgot-password: a rate limit reads like success, other errors read generic", async () => {
    search.mockReturnValue({ mode: "forgot" });
    auth.requestPasswordReset.mockResolvedValue({ data: null, error: { message: "Too many requests", status: 429 } });
    renderWithQueries(<Page />);
    fill(/email/i, "a@x.test");
    submit(/send reset link/i);
    expect((await screen.findByRole("status")).textContent).toMatch(/reset link is on its way/i);
    cleanup();
    auth.requestPasswordReset.mockResolvedValue({ data: null, error: { message: "network down", status: 500 } });
    renderWithQueries(<Page />);
    fill(/email/i, "a@x.test");
    submit(/send reset link/i);
    expect(auth.requestPasswordReset).toHaveBeenCalledWith({ email: "a@x.test", redirectTo: "/reset-password" });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/couldn’t send a link right now/i);
    expect(alert.textContent).not.toContain("network down");
  });

  it("is the Claude export's log-in: eyebrow, heading, the two fields, the button, then the quiet ways on, with no tabs", () => {
    renderWithQueries(<Page />);
    const main = screen.getByRole("main");
    expect(screen.queryByRole("tab")).toBeNull();
    const form = screen.getByRole("form", { name: "Log in to your constellation" });
    const order = [screen.getByText("Members"), screen.getByRole("heading", { level: 1, name: "Log in to your constellation" }), ...form.querySelectorAll("input"),
      screen.getByRole("button", { name: "Log in" }), screen.getByRole("button", { name: "Create an account" }), screen.getByRole("link", { name: "Apply to join" }),
      screen.getByRole("region", { name: "The language of the Collective" })];
    expect(order).toHaveLength(8);
    order.slice(1).forEach((el, n) => expect(order[n]!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING, `${n}`).toBeTruthy());
    expect(screen.getByLabelText(/^email/i).getAttribute("placeholder")).toBe("you@email.com");
    // The export's preview-only pieces: a constellation to choose, and "any email and password logs you in".
    expect(within(main).queryByRole("combobox")).toBeNull();
    expect(main.textContent).not.toMatch(/preview only/i);
    // The Star dictionary closes the page, and leads nowhere: /auth is open without the PIN.
    // Its ten star-map symbols are decorative images (empty alt), the only images it may hold.
    const dictionary = main.lastElementChild!;
    expect(dictionary.querySelector("a, button")).toBeNull();
    const words = [...dictionary.querySelectorAll(".twc-dict__list--words > div")];
    expect(words).toHaveLength(10);
    for (const row of words) {
      expect(row.querySelectorAll("img.twc-dict__symbol")).toHaveLength(1);
      expect(row.querySelector("img")!.getAttribute("alt")).toBe("");
    }
    expect(dictionary.querySelectorAll("img")).toHaveLength(10);
    expect(screen.getAllByRole("main").map((m) => m.id)).toEqual(["main"]);
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(screen.getByRole("contentinfo")).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("goes to Create account and back from the lines under the button: what she typed stays, and focus lands in the form, which is named by its heading", async () => {
    renderWithQueries(<Page />);
    fill(/^email/i, "rosa@x.test");
    fireEvent.click(screen.getByRole("button", { name: "Create an account" }));
    const signUpForm = screen.getByRole("form", { name: "Open your member account" });
    const name = within(signUpForm).getByLabelText(/full name/i);
    await vi.waitFor(() => expect(document.activeElement).toBe(name));
    expect((screen.getByLabelText(/^email/i) as HTMLInputElement).value).toBe("rosa@x.test");
    expect(screen.queryByRole("button", { name: "Create an account" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Log in" }));
    const logInForm = screen.getByRole("form", { name: "Log in to your constellation" });
    const email = within(logInForm).getByLabelText(/^email/i) as HTMLInputElement;
    await vi.waitFor(() => expect(document.activeElement).toBe(email));
    expect(email.value).toBe("rosa@x.test");
    expect(screen.queryByLabelText(/full name/i)).toBeNull();
    expect(auth.signIn.email).not.toHaveBeenCalled();
  });

  it("opens in the mode named in the URL: ?mode=forgot and ?mode=signup", () => {
    search.mockReturnValue({ mode: "forgot" });
    renderWithQueries(<Page />);
    expect(screen.getByRole("heading", { level: 1, name: "Reset your password" })).toBeTruthy();
    expect(screen.queryByLabelText(/^password/i)).toBeNull();
    expect(screen.getByRole("button", { name: "Back to log in" })).toBeTruthy();
    cleanup();
    search.mockReturnValue({ mode: "signup" });
    renderWithQueries(<Page />);
    expect(screen.getByRole("heading", { level: 1, name: "Open your member account" })).toBeTruthy();
    expect(screen.getByLabelText(/full name/i)).toBeTruthy();
  });

  it("validates the mode search param", () => {
    const validate = Route.options.validateSearch as (s: Record<string, unknown>) => unknown;
    expect(validate({ mode: "signup" })).toEqual({ mode: "signup" });
    expect(validate({ mode: "admin" })).toEqual({});
  });

  it("keeps ?email= only as a string of at most 254 characters", () => {
    const validate = Route.options.validateSearch as (s: Record<string, unknown>) => unknown;
    expect(validate({ mode: "signup", email: "rosa@x.test" })).toEqual({ mode: "signup", email: "rosa@x.test" });
    expect(validate({ email: ` ${"a".repeat(242)}@example.com ` })).toEqual({ email: `${"a".repeat(242)}@example.com` });
    for (const email of [`${"a".repeat(243)}@example.com`, "", "  ", 42, ["rosa@x.test"], { a: 1 }, null]) {
      expect(validate({ email })).toEqual({});
    }
  });

  describe("email prefill", () => {
    afterEach(() => window.history.replaceState(null, ""));
    const email = () => screen.getByLabelText(/email/i) as HTMLInputElement;

    it("fills the Email field from ?email= (the welcome email's link), on Create account, and nothing else", async () => {
      search.mockReturnValue({ mode: "signup", email: "rosa@x.test" });
      const { container } = renderWithQueries(<Page />);
      await vi.waitFor(() => expect(email().value).toBe("rosa@x.test"));
      expect(screen.getByRole("heading", { level: 1, name: "Open your member account" })).toBeTruthy();
      expect((screen.getByLabelText(/full name/i) as HTMLInputElement).value).toBe("");
      // Only the field's value: the address isn't written anywhere on the page.
      expect(container.textContent).not.toContain("rosa@x.test");
      // Switching to Log in keeps it.
      fireEvent.click(screen.getByRole("button", { name: "Log in" }));
      expect(email().value).toBe("rosa@x.test");
    });

    it("fills it from the history state handed on by /join/thanks", async () => {
      window.history.replaceState({ applicantEmail: "bea@x.test" }, "");
      search.mockReturnValue({ mode: "signup" });
      renderWithQueries(<Page />);
      await vi.waitFor(() => expect(email().value).toBe("bea@x.test"));
    });

    it("fills Full name from the name handed on with it, and only on Create account (PUB-8)", async () => {
      window.history.replaceState({ applicantEmail: "bea@x.test", applicantName: "Bea Reviewer" }, "");
      renderWithQueries(<Page />);
      await vi.waitFor(() => expect(email().value).toBe("bea@x.test"));
      fireEvent.click(screen.getByRole("button", { name: "Create an account" }));
      await vi.waitFor(() => expect((screen.getByLabelText(/full name/i) as HTMLInputElement).value).toBe("Bea Reviewer"));
    });

    it("ignores a handed-on name that isn't a short string", async () => {
      window.history.replaceState({ applicantName: "x".repeat(121) }, "");
      search.mockReturnValue({ mode: "signup" });
      renderWithQueries(<Page />);
      await new Promise((r) => setTimeout(r, 10));
      expect((screen.getByLabelText(/full name/i) as HTMLInputElement).value).toBe("");
    });

    it("ignores a handed-on value that isn't a short string", async () => {
      window.history.replaceState({ applicantEmail: `${"a".repeat(260)}@x.test` }, "");
      renderWithQueries(<Page />);
      await new Promise((r) => setTimeout(r, 10));
      expect(email().value).toBe("");
    });
  });

  it("ties a sign-in error to the fields it is about", async () => {
    auth.signIn.email.mockResolvedValue({ data: null, error: { message: "Invalid email or password", status: 401 } });
    renderWithQueries(<Page />);
    fill(/email/i, "a@x.test");
    fill(/^password/i, "wrongpass");
    submit(/^log in$/i);
    const alert = await screen.findByRole("alert");
    expect(screen.getByLabelText(/email/i).getAttribute("aria-describedby")).toBe(alert.id);
    expect(screen.getByLabelText(/^password/i).getAttribute("aria-invalid")).toBe("true");
  });

  describe("sign-up", () => {
    const signUp = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create an account" }));
      fill(/full name/i, "Rosa");
      fill(/email/i, "rosa@x.test");
      fill(/^password/i, "longenough");
      submit(/^create account$/i);
    };

    // New and existing emails must read exactly the same, so sign-up can't be used to probe for accounts.
    const neutral = async () => (await screen.findByRole("status")).textContent;

    it.each([
      ["a new email", { data: { token: null, user: { id: "u1" } }, error: null }],
      ["an 'already exists' error code", { data: null, error: { message: "x", code: "USER_ALREADY_EXISTS", status: 422 } }],
      ["the 'use another email' variant", { data: null, error: { message: "x", code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL", status: 422 } }],
    ])("answers %s with the same neutral notice and no error", async (_label, result) => {
      auth.signUp.email.mockResolvedValue(result);
      renderWithQueries(<Page />);
      await signUp();
      expect(auth.signUp.email).toHaveBeenCalledWith({ email: "rosa@x.test", password: "longenough", name: "Rosa", callbackURL: "/verified" });
      expect(await neutral()).toMatch(/check your inbox.*already have an account/i);
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("then moves focus to the notice, puts the filled form away and offers to send the link again", async () => {
      auth.signUp.email.mockResolvedValue({ data: { token: null, user: { id: "u1" } }, error: null });
      renderWithQueries(<Page />);
      await signUp();
      const note = await screen.findByRole("status");
      await vi.waitFor(() => expect(document.activeElement).toBe(note));
      expect(within(note).getByRole("heading", { name: "Almost there" })).toBeTruthy();
      expect(screen.queryByLabelText(/^password/i)).toBeNull();
      expect(screen.queryByRole("button", { name: /^create account$/i })).toBeNull();
      expect(screen.getByRole("button", { name: "Send the link again" })).toBeTruthy();
    });

    it.each([
      ["sent", { data: { status: true }, error: null }],
      ["rate-limited", { data: null, error: { message: "Too many requests", status: 429 } }],
    ])("Send the link again (%s) answers the same for every address, and focuses it", async (_label, result) => {
      auth.signUp.email.mockResolvedValue({ data: null, error: { message: "x", code: "USER_ALREADY_EXISTS", status: 422 } });
      auth.sendVerificationEmail.mockResolvedValue(result);
      renderWithQueries(<Page />);
      await signUp();
      // The notice takes focus in an effect that runs after the commit that shows it (`sentCount` in auth.tsx), so
      // focus is awaited, never read on the same tick as the text: under load the poll can land between the two.
      const note = await screen.findByRole("status");
      await vi.waitFor(() => expect(document.activeElement).toBe(note)); // the sign-up's own focus, before the blur
      note.blur();
      expect(document.activeElement).not.toBe(note);
      fireEvent.click(screen.getByRole("button", { name: "Send the link again" }));
      await vi.waitFor(() => {
        expect(screen.getByRole("status").textContent).toMatch(/sent again: if this email is waiting to be confirmed, a fresh link is on its way/i);
        expect(document.activeElement).toBe(screen.getByRole("status"));
      });
      expect(auth.sendVerificationEmail).toHaveBeenCalledWith({ email: "rosa@x.test", callbackURL: "/verified" });
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("Send the link again: a failure reads generic, never the upstream words", async () => {
      auth.signUp.email.mockResolvedValue({ data: { token: null, user: { id: "u1" } }, error: null });
      auth.sendVerificationEmail.mockResolvedValue({ data: null, error: { message: "smtp down", status: 500 } });
      renderWithQueries(<Page />);
      await signUp();
      await screen.findByRole("status");
      fireEvent.click(screen.getByRole("button", { name: "Send the link again" }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toMatch(/couldn’t send a link right now/i);
      expect(alert.textContent).not.toContain("smtp down");
    });

    it("Use a different email brings the form back, empty, with focus on Email", async () => {
      auth.signUp.email.mockResolvedValue({ data: { token: null, user: { id: "u1" } }, error: null });
      renderWithQueries(<Page />);
      await signUp();
      await screen.findByRole("status");
      fireEvent.click(screen.getByRole("button", { name: "Use a different email" }));
      expect(screen.queryByRole("status")).toBeNull();
      await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/email/i)));
      expect((screen.getByLabelText(/email/i) as HTMLInputElement).value).toBe("");
      expect(screen.getByRole("button", { name: /^create account$/i })).toBeTruthy();
    });

    it("shows the password rule for a weak password, and generic copy for anything else", async () => {
      auth.signUp.email.mockResolvedValue({ data: null, error: { message: "Password too short", code: "PASSWORD_TOO_SHORT", status: 400 } });
      renderWithQueries(<Page />);
      await signUp();
      expect((await screen.findByRole("alert")).textContent).toBe("Password too short");
      cleanup();
      auth.signUp.email.mockResolvedValue({ data: null, error: { message: "Failed to create user", code: "FAILED_TO_CREATE_USER", status: 500 } });
      renderWithQueries(<Page />);
      await signUp();
      expect((await screen.findByRole("alert")).textContent).toMatch(/couldn’t create your account/i);
    });
  });
});

describe("/auth focus", () => {
  it("moves focus to the Email field when Forgot password? and Back to log in replace the form", async () => {
    renderWithQueries(<Page />);
    fireEvent.click(screen.getByRole("button", { name: /forgot password\?/i }));
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/email/i)));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/reset your password/i);
    (document.activeElement as HTMLElement).blur();
    fireEvent.click(screen.getByRole("button", { name: /back to log in/i }));
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/email/i)));
  });
});

describe("/auth after a password reset", () => {
  it("?reset=done shows that the password is changed, as a status notice above Sign in", () => {
    search.mockReturnValue({ reset: "done" });
    renderWithQueries(<Page />);
    const note = screen.getByRole("status");
    expect(within(note).getByRole("heading", { name: "Password changed" })).toBeTruthy();
    expect(note.textContent).toContain("Your password is changed. Sign in with your new one.");
    expect(screen.getByRole("heading", { level: 1, name: "Log in to your constellation" })).toBeTruthy();
  });

  it("goes when she switches forms, and never shows without the flag", () => {
    search.mockReturnValue({ reset: "done" });
    renderWithQueries(<Page />);
    fireEvent.click(screen.getByRole("button", { name: "Create an account" }));
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();
    search.mockReturnValue({});
    renderWithQueries(<Page />);
    expect(screen.queryByText(/password is changed/)).toBeNull();
  });

  it("validateSearch keeps only reset=done", () => {
    const validate = Route.options.validateSearch as (s: Record<string, unknown>) => unknown;
    expect(validate({ reset: "done" })).toEqual({ reset: "done" });
    expect(validate({ reset: "yes", mode: "forgot" })).toEqual({ mode: "forgot" });
  });
});

describe("/auth's own check before sending (PUB-6)", () => {
  it("an empty Create account names each field under it, marks it invalid, focuses the first and sends nothing", async () => {
    search.mockReturnValue({ mode: "signup" });
    renderWithQueries(<Page />);
    const form = screen.getByRole("button", { name: /^create account$/i }).closest("form")!;
    expect(form.noValidate).toBe(true);
    submit(/^create account$/i);
    const name = screen.getByLabelText(/full name/i), email = screen.getByLabelText(/^email/i), password = screen.getByLabelText(/^password/i);
    for (const [input, words] of [[name, "Please tell us your name."], [email, "Please enter your email."], [password, "Please choose a password of at least 8 characters."]] as const) {
      expect(input.getAttribute("aria-invalid")).toBe("true");
      const ids = input.getAttribute("aria-describedby")!.split(" ");
      expect(ids.map((id) => document.getElementById(id)?.textContent)).toContain(words);
    }
    expect(password.getAttribute("aria-describedby")).toContain("password-hint");
    await vi.waitFor(() => expect(document.activeElement).toBe(name));
    expect(auth.signUp.email).not.toHaveBeenCalled();
  });

  it("focuses the first field only once its message is tied to it, and again when she is already on it", async () => {
    renderWithQueries(<Page />);
    const email = screen.getByLabelText(/^email/i);
    const described: (string | null)[] = [];
    email.addEventListener("focus", () => described.push(email.getAttribute("aria-describedby")));
    submit(/^log in$/i);
    await vi.waitFor(() => expect(document.activeElement).toBe(email));
    expect(described).toEqual(["email-error"]);
    fireEvent.submit(email.closest("form")!); // Enter in the field she is on
    await vi.waitFor(() => expect(described).toHaveLength(2));
    expect(document.activeElement).toBe(email);
  });

  it("takes an address the browser itself would refuse (rosa@example!.com) as a field error, sending nothing", async () => {
    search.mockReturnValue({ mode: "signup" });
    renderWithQueries(<Page />);
    fill(/full name/i, "Rosa");
    fill(/^email/i, "rosa@example!.com");
    fill(/^password/i, "longenough");
    submit(/^create account$/i);
    expect(screen.getByText("Please check your email: it should look like name@example.com.")).toBeTruthy();
    expect(auth.signUp.email).not.toHaveBeenCalled();
  });

  it("a short password or an address that isn't one is caught before sign-up; once right, it sends", async () => {
    search.mockReturnValue({ mode: "signup" });
    auth.signUp.email.mockResolvedValue({ data: { token: null, user: { id: "u1" } }, error: null });
    renderWithQueries(<Page />);
    fill(/full name/i, "Rosa");
    fill(/^email/i, "rosa-at-x");
    fill(/^password/i, "short");
    submit(/^create account$/i);
    expect(screen.getByText("Please check your email: it should look like name@example.com.")).toBeTruthy();
    expect(screen.getByText("Please choose a password of at least 8 characters.")).toBeTruthy();
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/^email/i)));
    expect(screen.getByLabelText(/full name/i).getAttribute("aria-invalid")).toBeNull();
    fill(/^email/i, "rosa@x.test");
    fill(/^password/i, "longenough");
    submit(/^create account$/i);
    await vi.waitFor(() => expect(auth.signUp.email).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/please check your email/i)).toBeNull();
  });

  it("Log in asks for both fields, but leaves a short password to the server; the messages go when she switches forms", async () => {
    renderWithQueries(<Page />);
    submit(/^log in$/i);
    expect(screen.getByText("Please enter your email.")).toBeTruthy();
    expect(screen.getByText("Please enter your password.")).toBeTruthy();
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/^email/i)));
    expect(auth.signIn.email).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Create an account" }));
    expect(screen.queryByText(/please enter your/i)).toBeNull();
  });
});

describe("/auth's tab title (PUB-3)", () => {
  const titles = () => (Route.options.head as (c: { match: { search: object } }) => { meta: { title?: string }[] });
  it("names the form in the URL's mode, and follows the form she is on and the code step", async () => {
    expect(titles()({ match: { search: {} } }).meta[0]!.title).toBe("Member Sign In — The Women’s Collective");
    expect(titles()({ match: { search: { mode: "signup" } } }).meta[0]!.title).toBe("Create Account — The Women’s Collective");
    expect(titles()({ match: { search: { mode: "forgot" } } }).meta[0]!.title).toBe("Reset Password — The Women’s Collective");
    renderWithQueries(<Page />);
    expect(document.title).toBe("Member Sign In — The Women’s Collective");
    fireEvent.click(screen.getByRole("button", { name: "Create an account" }));
    expect(document.title).toBe("Create Account — The Women’s Collective");
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));
    fireEvent.click(screen.getByRole("button", { name: /forgot password/i }));
    expect(document.title).toBe("Reset Password — The Women’s Collective");
    fireEvent.click(screen.getByRole("button", { name: /back to log in/i }));
    auth.signIn.email.mockResolvedValue({ data: { twoFactorRedirect: true }, error: null });
    auth.$fetch.mockResolvedValue({ data: { status: true }, error: null }); // the code step emails a code as it opens
    fill(/^email/i, "ada@x.test");
    fill(/^password/i, "correct horse");
    submit(/^log in$/i);
    await screen.findByRole("heading", { name: /enter your code/i });
    await waitFor(() => expect(document.title).toBe("Enter Your Code — The Women’s Collective")); // set after the step draws
  });
});

describe("/auth two-step sign-in (audit A-23)", () => {
  async function toCodeStep() {
    auth.signIn.email.mockResolvedValue({ data: { twoFactorRedirect: true, twoFactorMethods: ["otp"] }, error: null });
    auth.$fetch.mockResolvedValue({ data: { status: true }, error: null });
    renderWithQueries(<Page />);
    fill(/email/i, "ada@x.test");
    fill(/^password/i, "correct horse");
    submit(/^log in$/i);
    const heading = await screen.findByRole("heading", { name: /enter your code/i });
    // The step emails her a code as it opens, once.
    await vi.waitFor(() => expect(auth.$fetch).toHaveBeenCalledWith("/two-factor/send-otp", { method: "POST", body: {} }));
    await screen.findByText(/emailed you a 6-digit code/i);
    return heading;
  }

  it("after the password, emails a code and asks for it; signed in only once it passes", async () => {
    await toCodeStep();
    expect(auth.$fetch).toHaveBeenCalledTimes(1);
    expect(emitted).toEqual([]);
    auth.$fetch.mockResolvedValue({ data: { token: "t" }, error: null });
    fill(/^code$/i, "123 456");
    submit(/^log in$/i);
    await vi.waitFor(() => expect(emitted).toEqual(["SIGNED_IN"]));
    expect(auth.$fetch).toHaveBeenCalledWith("/two-factor/verify-otp", { method: "POST", body: { code: "123456" } });
  });

  it("sends a new code on request, and says when one has run out", async () => {
    await toCodeStep();
    fireEvent.click(screen.getByRole("button", { name: /send a new code/i }));
    expect(await screen.findByText(/sent a new code/i)).toBeTruthy();
    expect(auth.$fetch).toHaveBeenCalledTimes(2);
    auth.$fetch.mockResolvedValueOnce({ data: null, error: { code: "OTP_HAS_EXPIRED", status: 400 } });
    fill(/^code$/i, "123456");
    submit(/^log in$/i);
    expect((await screen.findByRole("alert")).textContent).toMatch(/run out/);
    expect(emitted).toEqual([]);
  });

  it("a refused resend keeps the code she has and says why; near the step's end it still takes her code, or starts again", async () => {
    await toCodeStep();
    auth.$fetch.mockResolvedValueOnce({ data: null, error: { code: "TOO_MANY_CODES", status: 429 } });
    fireEvent.click(screen.getByRole("button", { name: /send a new code/i }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/sent you several codes/);
    expect(screen.getByText(/emailed you a 6-digit code/i)).toBeTruthy();
    auth.$fetch.mockResolvedValueOnce({ data: null, error: { code: "SIGN_IN_ENDING", status: 401 } });
    fireEvent.click(screen.getByRole("button", { name: /send a new code/i }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/use the one you have, or start again/i);
    expect(screen.queryByText(/this sign-in timed out/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /send a new code/i })).toBeNull();
    expect(screen.getByRole("button", { name: /start again/i })).toBeTruthy();
    // The code she has still signs her in.
    auth.$fetch.mockResolvedValueOnce({ data: { token: "t" }, error: null });
    fill(/^code$/i, "123456");
    submit(/^log in$/i);
    await vi.waitFor(() => expect(emitted).toEqual(["SIGNED_IN"]));
    expect(auth.$fetch).toHaveBeenLastCalledWith("/two-factor/verify-otp", { method: "POST", body: { code: "123456" } });
  });

  it("says a wrong code plainly, and takes a backup code instead", async () => {
    await toCodeStep();
    auth.$fetch.mockResolvedValueOnce({ data: null, error: { code: "INVALID_CODE", status: 401 } });
    fill(/^code$/i, "000000");
    submit(/^log in$/i);
    expect((await screen.findByRole("alert")).textContent).toMatch(/didn’t work/);
    expect(emitted).toEqual([]);
    // The disabled button dropped focus to the page: it goes back to the code, which names its error (ADM-6 d).
    const code = screen.getByLabelText(/^code$/i);
    await vi.waitFor(() => expect(document.activeElement).toBe(code));
    expect(code.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
    const toBackup = screen.getByRole("button", { name: /use a backup code/i });
    expect(toBackup.className).toMatch(/\btwc-hit\b/); // a 44px target on a phone (ADM-11): TextButton's hit area
    fireEvent.click(toBackup);
    auth.$fetch.mockResolvedValueOnce({ data: { token: "t" }, error: null });
    fill(/backup code/i, "abcde-fghij");
    submit(/^log in$/i);
    await vi.waitFor(() => expect(emitted).toEqual(["SIGNED_IN"]));
    expect(auth.$fetch).toHaveBeenLastCalledWith("/two-factor/verify-backup-code", { method: "POST", body: { code: "abcde-fghij" } });
  });
});
