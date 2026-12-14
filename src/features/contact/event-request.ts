// The two event requests, /events/propose and /events/host (owner's request, 2026-12-14): their choices, limits and the
// one check the page (inline errors) and POST /api/event-requests run. Stored in inbox_messages (migration 0076), where
// the constellation and the type are the names as written here.
import { CONSTELLATIONS } from "@/app/canvas/constellations";
import { checkPerson, LIMITS, NOT_FROM_THE_FORM, order } from "./schema";

export type EventRequestKind = "event_proposal" | "event_host";
export const isEventRequestKind = (v: unknown): v is EventRequestKind => v === "event_proposal" || v === "event_host";

export const CONSTELLATION_NAMES: readonly string[] = CONSTELLATIONS.map((c) => c.name);
/** What she can propose and what she can host, as the approved prototype lists them. */
export const EVENT_TYPES: Record<EventRequestKind, readonly string[]> = {
  event_proposal: ["Panel", "Workshop", "Social or happy hour", "Coffee", "Something else"],
  event_host: ["Coffee Connection", "Happy hour", "Workshop", "Panel", "Something else"],
};
export const EVENT_LIMITS = { ...LIMITS, place: 200, guests: 60 } as const;

/** Exactly what POST /api/event-requests accepts. `business`, `place` and `guests` are the host form's; blank on an idea. */
export type EventRequest = {
  kind: EventRequestKind; name: string; email: string; constellation: string; event_type: string;
  business: string; place: string; guests: string; message: string; consent: true;
  /** A field people never see: a bot that fills it is thanked and dropped by the server. */
  honeypot: string;
};
export type EventField = Exclude<keyof EventRequest, "kind" | "honeypot">;
export type EventErrors = Partial<Record<EventField | "form", string>>;

/** Each form's fields, in the order the page asks them. */
export const EVENT_FIELDS: Record<EventRequestKind, EventField[]> = {
  event_proposal: ["name", "email", "constellation", "event_type", "message", "consent"],
  event_host: ["name", "email", "constellation", "business", "place", "guests", "event_type", "message", "consent"],
};

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** The trimmed request, or the problems with it, one per field in form order; a key that form never sends is refused as `form`. */
export function checkEventRequest(input: Record<string, unknown>): { value: EventRequest } | { errors: EventErrors } {
  const kind = input.kind;
  if (!isEventRequestKind(kind)) return { errors: { form: NOT_FROM_THE_FORM } };
  const host = kind === "event_host";
  const fields = EVENT_FIELDS[kind];
  // The idea form has no venue fields: a blank one (the type's own shape) is fine, a filled one isn't from the form.
  const sent = Object.keys(input).filter((k) => k !== "kind" && k !== "honeypot" && !(["business", "place", "guests"].includes(k) && input[k] === ""));
  if (sent.some((k) => !(fields as string[]).includes(k))) return { errors: { form: NOT_FROM_THE_FORM } };

  const errors: EventErrors = {};
  const person = checkPerson(input, errors);
  if (!person.message) {
    if (host) delete errors.message;
    else errors.message = "Please tell us your idea.";
  }
  const constellation = text(input.constellation);
  const event_type = text(input.event_type);
  const business = text(input.business);
  const place = text(input.place);
  const guests = text(input.guests);
  if (!CONSTELLATION_NAMES.includes(constellation)) errors.constellation = "Please choose a constellation.";
  if (!EVENT_TYPES[kind].includes(event_type)) errors.event_type = host ? "Please choose what you’d like to host." : "Please choose a type of event.";
  if (host && !business) errors.business = "Please tell us the name of your venue or business.";
  else if (business.length > EVENT_LIMITS.business) errors.business = `Please keep the name under ${EVENT_LIMITS.business} characters.`;
  if (place.length > EVENT_LIMITS.place) errors.place = `Please keep the address under ${EVENT_LIMITS.place} characters.`;
  if (guests.length > EVENT_LIMITS.guests) errors.guests = `Please keep this under ${EVENT_LIMITS.guests} characters.`;
  return Object.keys(errors).length
    ? { errors: order(errors, fields) }
    : { value: { kind, ...person, constellation, event_type, business, place, guests, honeypot: text(input.honeypot) } };
}
