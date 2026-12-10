// The applicant's email and name, handed from a sent /join to /join/thanks and on to /auth's Create account, so she
// needn't type them again (PUB-8). It travels in the history entry's state, never in the URL (no address in logs, history or a referrer).
// Client-safe: no server imports.

declare module "@tanstack/history" {
  interface HistoryState {
    /** Only ever her own address, typed on /join in this tab. */
    applicantEmail?: string;
    /** Only ever her own name, typed on /join in this tab. */
    applicantName?: string;
    /** A paid plan sent signed out: step 5's link went to her inbox (membership payments slice B3). */
    payLinkEmailed?: boolean;
  }
}

/** The longest address the application and Better Auth accept. */
const EMAIL_MAX = 254;
/** The longest name a profile holds (a sign-up name is cut to it). */
const NAME_MAX = 120;

/** A prefill for an email field: a non-empty string of at most 254 characters, else nothing. Only ever a field's value. */
export function prefillEmail(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const email = value.trim();
  return email && email.length <= EMAIL_MAX ? email : undefined;
}

/** Whether this history entry says step 5's link was emailed to her, read after hydration. */
export function readPayLinkEmailed(): boolean {
  if (typeof window === "undefined") return false;
  const state: unknown = window.history.state;
  return !!state && typeof state === "object" && (state as { payLinkEmailed?: unknown }).payLinkEmailed === true;
}

/** A prefill for a name field: a non-empty string of at most 120 characters, else nothing. */
export function prefillName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.trim();
  return name && name.length <= NAME_MAX ? name : undefined;
}

const handedOn = (): { applicantEmail?: unknown; applicantName?: unknown } | undefined => {
  if (typeof window === "undefined") return undefined;
  const state: unknown = window.history.state;
  return state && typeof state === "object" ? state : undefined;
};

/** The address handed on in this history entry, read in the browser after hydration (the server never has it). */
export function readHandoffEmail(): string | undefined {
  return prefillEmail(handedOn()?.applicantEmail);
}

/** The name handed on with it, read the same way. */
export function readHandoffName(): string | undefined {
  return prefillName(handedOn()?.applicantName);
}

/** The history state that hands her email and name on, or nothing when there is neither. */
export function handoffState(email?: string, name?: string): { applicantEmail?: string; applicantName?: string } | undefined {
  const state = { ...(email ? { applicantEmail: email } : {}), ...(name ? { applicantName: name } : {}) };
  return Object.keys(state).length ? state : undefined;
}
