// The /contact message and the /partnerships inquiry: their shapes, limits, and the one check both the forms
// (inline errors) and the server (POST /api/contact, /api/partnerships; defence in depth) run. Plain strings only —
// the server stores them (inbox_messages, migration 0002) and sends them as plain-text email.

export const TOPICS = [
  "A question about membership",
  "Hosting or sponsoring an event",
  "Partnerships",
  "Applying for a leadership seat",
  "Press",
  "Nominating someone for Member Monday",
  "Accessibility",
  "Reporting conduct",
  "Something else",
] as const;
export type Topic = (typeof TOPICS)[number];
/**
 * What a link to the form opens it on: /leadership's "Apply for this seat" (`/contact?seat=<role>, <team>`), a member
 * profile's "Ask for an introduction" (`?meet=<name>, member no. <n>`) and its "Report this profile" (`?report=`).
 */
export function opening({ seat, meet, report }: { seat?: string; meet?: string; report?: string }): { topic: Topic; message: string } | undefined {
  if (seat) return { topic: "Applying for a leadership seat", message: `I’d like to apply for: ${seat}.\n\n` };
  if (meet) return { topic: "Something else", message: `I’d like an introduction to ${meet}.\n\nWhy I’d like to meet her: ` };
  if (report) return { topic: "Reporting conduct", message: `This is about the profile of ${report}.\n\n` };
  return undefined;
}

/** What a partner is interested in: the /partnerships form's choices, in the prototype's words (owner, 2026-12-14). */
export const INTERESTS = [
  "Newsletter sponsorship",
  "Event sponsorship",
  "Co-creating an event",
  "Funding a membership",
  "Supporting the whole Collective",
  "One constellation",
  "Other",
] as const;
export type Interest = (typeof INTERESTS)[number];

/**
 * An inquiry's stored message: her interest on its own first line, then her words, so the Inbox, the reply's quote and
 * Eve all carry it. Inquiries from before the interests have no such line; their `collaboration_type` (one of migration
 * 0002's five values) says what they were about, and is "other" on every inquiry that has the line.
 */
export const withInterest = (interest: Interest, message: string) => `Interested in: ${interest}\n\n${message}`;
/** The interest a stored partnership message opens with, or null on an older one. */
export const interestOf = (message: string): string | null => /^Interested in: (.+)\n/.exec(message)?.[1] ?? null;

export const LIMITS = { name: 120, email: 254, business: 120, message: 5000 } as const;
/** An inquiry leaves room for its interest line inside the 5000 characters the table holds. */
export const PARTNERSHIP_LIMITS = { ...LIMITS, message: 4900 } as const;
/** Same rule as the applications.email check in migration 0001. */
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

type Person = { name: string; email: string; message: string; consent: true };
export type ContactInput = Person & { topic: Topic };
export type PartnershipInput = Person & { business: string; interest: Interest };
export type ContactField = keyof ContactInput;
export type ContactErrors = Partial<Record<ContactField, string>>;
export type PartnershipErrors = Partial<Record<keyof PartnershipInput | "form", string>>;

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
/** A checkbox sends "on" in a form post; JSON callers send true. */
const ticked = (v: unknown) => v === true || v === "on";

/** The fields every form here shares (event-request.ts too), trimmed, with their problems added to `errors`. */
export function checkPerson(input: Record<string, unknown>, errors: Partial<Record<keyof Person, string>>, most: number = LIMITS.message): Person {
  const name = text(input.name);
  const email = text(input.email);
  const message = text(input.message);
  if (!name) errors.name = "Please tell us your name.";
  else if (name.length > LIMITS.name) errors.name = `Please keep your name under ${LIMITS.name} characters.`;
  if (!email) errors.email = "Please give us an email so we can reply.";
  else if (email.length > LIMITS.email || !EMAIL.test(email)) errors.email = "Please check your email: it should look like name@example.com.";
  if (!message) errors.message = "Please write a message.";
  else if (message.length > most) errors.message = `Please keep your message under ${most} characters.`;
  if (!ticked(input.consent)) errors.consent = "Please tick the box so we can hold your details to reply.";
  return { name, email, message, consent: true };
}

/** The trimmed message, or the problems with it, one per field (in form order). */
export function checkContact(input: Record<string, unknown>): { value: ContactInput } | { errors: ContactErrors } {
  const errors: ContactErrors = {};
  const { name, email, message, consent } = checkPerson(input, errors);
  const topic = text(input.topic);
  if (!TOPICS.includes(topic as Topic)) errors.topic = "Please choose what it’s about.";
  return Object.keys(errors).length
    ? { errors: order(errors, ["name", "email", "topic", "message", "consent"]) }
    : { value: { name, email, topic: topic as Topic, message, consent } };
}

/** Every key the /partnerships form sends: its fields, the honeypot and the wire's `kind`. */
const PARTNERSHIP_KEYS = new Set(["kind", "name", "email", "business", "interest", "message", "consent", "honeypot"]);
export const NOT_FROM_THE_FORM = "Some answers didn’t come through as the form sends them. Please reload the page and try again.";

/**
 * The trimmed inquiry, or the problems with it, one per field (in form order). The page and the server run this one
 * check; a key the form never sends (or a `kind` other than "partnership") is refused as `form`.
 */
export function checkPartnership(input: Record<string, unknown>): { value: PartnershipInput } | { errors: PartnershipErrors } {
  if (Object.keys(input).some((k) => !PARTNERSHIP_KEYS.has(k)) || (input.kind !== undefined && input.kind !== "partnership")) {
    return { errors: { form: NOT_FROM_THE_FORM } };
  }
  const errors: PartnershipErrors = {};
  const { name, email, message, consent } = checkPerson(input, errors, PARTNERSHIP_LIMITS.message);
  const business = text(input.business);
  const interest = text(input.interest);
  // Optional: a woman who funds a membership may have no business to name.
  if (business.length > LIMITS.business) errors.business = `Please keep your business name under ${LIMITS.business} characters.`;
  if (!INTERESTS.includes(interest as Interest)) errors.interest = "Please choose what you’re interested in.";
  return Object.keys(errors).length
    ? { errors: order(errors, ["name", "email", "business", "interest", "message", "consent"]) }
    : { value: { name, email, business, interest: interest as Interest, message, consent } };
}

/** The same errors with keys in form order, so the first one is the first field to fix. */
export function order<K extends string>(errors: Partial<Record<K, string>>, keys: K[]): Partial<Record<K, string>> {
  return Object.fromEntries(keys.filter((k) => errors[k]).map((k) => [k, errors[k]])) as Partial<Record<K, string>>;
}
