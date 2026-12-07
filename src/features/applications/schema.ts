// The /join application: the typed shape stored in `applications.answers`, and its one check (checkApplication),
// which the page runs on what it read from the form and the server runs on what arrived (audit A-24). Native
// validation runs first in the browser; the server's answer is final.

import { CONSTELLATIONS } from "@/app/canvas/constellations";
import { isAppliedPlan, type AppliedPlan } from "@/features/membership/plans";

/** The six community guidelines. Each is a separate commitment and every one must be accepted. */
export const GUIDELINES = [
  "I will treat members with respect and professionalism.",
  "I will not use the community for spam, aggressive sales, or mass messaging.",
  "I will protect other members’ personal and business information.",
  "I understand the community is for genuine relationships, local connection, and collaboration.",
  "I understand membership is subject to review.",
  "I confirm that this application is accurate and I may represent the business listed.",
] as const;

/** The page's answer choices (shared with the admin's copy of this form, `built-in-copies.ts`). */
export const locationOptions = ["Greenpoint", "Williamsburg", "Bushwick"];
export const queensOptions = ["Long Island City", "Astoria", "Sunnyside", "Woodside", "Jackson Heights", "Elmhurst", "East Elmhurst", "Forest Hills", "Rego Park"];
/**
 * One shared form with a link per area (user decision, 2026-11-22): each link has its own question. Applicants type their
 * neighborhood; `neighborhoods` are only the names we recognize, so Spotlight can name a member's area.
 */
export type Area = { id: string; name: string; borough: string; href: string; neighborhoods: readonly string[]; connection: string };
export const AREAS: readonly Area[] = [
  { id: "north-brooklyn", name: "North Brooklyn", borough: "Brooklyn", href: "/join?area=north-brooklyn", neighborhoods: locationOptions, connection: "What is your connection to North Brooklyn?" },
  { id: "queens", name: "Queens", borough: "Queens", href: "/join?area=queens", neighborhoods: queensOptions, connection: "What is your connection to Queens?" },
  // Open for applications before they are live (owner, 2026-12-07): their neighborhoods are the ones their band draws.
  ...([
    ["brownstone-brooklyn", "SB", "Brooklyn", "What is your connection to Brownstone Brooklyn?"],
    ["uptown-manhattan", "UP", "Manhattan", "What is your connection to Uptown Manhattan?"],
    ["downtown-manhattan", "DT", "Manhattan", "What is your connection to Downtown Manhattan?"],
  ] as const).map(([id, short, borough, connection]) => {
    const c = CONSTELLATIONS.find((x) => x.short === short)!;
    return { id, name: c.name, borough, href: `/join?area=${id}`, neighborhoods: c.hoods.split(" — "), connection };
  }),
];
/** The area a link names, or undefined: plain /join then asks, rather than assuming one. */
export const areaById = (id: unknown): Area | undefined => AREAS.find((a) => a.id === id);
/** The area a neighborhood is in, or undefined for one on neither list, so its wording stays neutral. */
export function areaOfPlace(place: string | null | undefined): Area | undefined {
  const name = place?.trim().toLowerCase();
  return name ? AREAS.find((a) => a.neighborhoods.some((n) => n.toLowerCase() === name)) : undefined;
}
export const connectionOptions = ["I live here", "I work here", "I own a business here", "I have clients here", "I regularly participate in the local community", "Other"];
export const industryOptions = ["Arts and culture", "Beauty and wellness", "Coaching and consulting", "Design and interiors", "Education", "Finance and legal", "Food and hospitality", "Health and fitness", "Marketing and media", "Mental health and healing", "Nonprofit and community work", "Parenting and family services", "Real estate", "Retail and products", "Technology", "Travel", "Writing and publishing", "Other"];
export const communityOptions = ["Professional connections", "Friendship and community", "Referrals", "Collaborators", "Clients", "Mentorship", "Education", "Local events", "Speaking opportunities", "Vendor opportunities", "Community resources", "Business visibility"];
export const supportOptions = ["Give referrals", "Make introductions", "Share knowledge", "Mentor", "Collaborate", "Host an event", "Sponsor an event", "Offer a member benefit", "Volunteer", "Other"];
export const eventOptions = ["Attend events", "Speak or teach", "Host an event", "Offer a venue", "Sponsor an event", "Provide products or services", "Volunteer"];
export const coffeeOptions = ["Yes — in person", "Yes — virtually", "Yes — either", "Not at this time"];
export const contactOptions = ["Email", "Phone", "Text", "WhatsApp", "Instagram", "LinkedIn"];
export const applicationContactOptions = ["Email", "Phone", "Text", "WhatsApp", "Any of these"];
export const heardOptions = ["A current member", "An event", "Social media", "Newsletter", "Search", "Word of mouth", "Other"];

/** Mirrors the `applications` table checks in migration 0001; `answersBytes` keeps a margin under the 32 KB jsonb check. */
export const LIMITS = { fullName: 120, email: 254, neighborhood: 60, text: 2000, answersBytes: 30 * 1024 } as const;
/** The `applications.email` check in migration 0001. */
export const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const DAY_MS = 24 * 60 * 60 * 1000;
export const DATE_ERROR = "Please enter today’s date.";
/** The signing date: a real calendar day, at most a year old, and no later than tomorrow in UTC (time zones run ahead). */
export function isSigningDate(value: unknown, now = Date.now()): boolean {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value && time <= now + DAY_MS && time >= now - 366 * DAY_MS;
}

export interface ApplicationAnswers {
  preferredName?: string;
  pronouns?: string;
  phone: string;
  /** What she typed under "Where are you based?"; also the application's `neighborhood`. */
  basedIn: string;
  /** Which area's link she applied through. Absent on applications from before areas. */
  area?: string;
  /** The plan she chose (Tiers spec §7 step 2): member or business. Absent on applications from before plans. */
  plan?: AppliedPlan;
  connection: string[];
  business?: string;
  role: string;
  website?: string;
  instagram?: string;
  linkedin?: string;
  otherProfile?: string;
  story: string;
  industry: string[];
  otherIndustry?: string;
  communityGoals: string[];
  idealReferral: string;
  communitySupport?: string;
  memberSupport: string[];
  coffee?: string;
  contactPreference?: string[];
  localShoutout?: string;
  // The WhatsApp community, spotlight, directory and headshot questions are no longer asked (owner decision, 2026-11-24).
  // Applications sent before then keep these answers as stored, and admins still read them.
  whatsapp?: { join: false } | { join: true; number: string; numberVisible: true; keepRespectful: true };
  spotlight?: { choice: "no" | "Please contact me first" } | { choice: "yes"; focus: string; publicationConsent: true };
  directory?:
    | { choice: "no" | "info" }
    | {
        choice: "yes";
        publicFields?: string[];
        email?: string;
        phone?: string;
        bio: string;
        services: string;
        publicationConsent: true;
        headshot: {
          contact?: string;
          officialOnly: true;
          photoConsent: true;
          placementNotGuaranteed: true;
          /** Only on applications sent before 2026-11-23. */
          paidSession?: true;
          extraFees?: true;
        };
      };
  events?: string[];
  partner: { choice: "no" } | { choice: "yes" | "maybe"; interest: string };
  newsletter: { subscribe: false } | { subscribe: true; emailConsent: true };
  applicationContact?: string;
  communityGuidelines: true;
  heardAbout?: string;
  referrer?: string;
  signature: string;
  date: string;
  finalConfirmation: true;
}

export type ApplicationInput = {
  email: string;
  fullName: string;
  neighborhood: string;
  answers: ApplicationAnswers;
  /** The hidden anti-spam field, as the page found it. The server decides: filled, it thanks and stores nothing. */
  honeypot?: string;
};

/** The wording of each question an error names, as the page shows it. */
const LABEL = {
  fullName: "Full name", email: "Email address", neighborhood: "Where are you based?", phone: "Phone number",
  role: "Professional title or role", story: "Tell us about yourself and your work", industry: "Industry",
  otherIndustry: "Describe your industry", communityGoals: "What are you hoping to find through the collective?",
  idealReferral: "Your ideal referral or connection", memberSupport: "How would you like to support other members?",
  partnerInterest: "Describe your interest", signature: "Electronic signature", date: "Date",
  preferredName: "Preferred name", pronouns: "Pronouns", business: "Business or organization name", website: "Business website",
  instagram: "Instagram", linkedin: "LinkedIn", otherProfile: "Other social or professional profile",
  communitySupport: "How can the community support you?",
  localShoutout: "Shout out a local business, organization, or resource you love", referrer: "Name of the member who referred you",
} as const;
const NEWSLETTER_CONSENT = "I consent to receive collective email and understand I can unsubscribe at any time.";
const FINAL_CONFIRMATION = "I have read and agreed to the permissions, statements, and community guidelines in this application.";

const OPTIONAL_TEXT = [
  "preferredName", "pronouns", "business", "website", "instagram", "linkedin", "otherProfile", "communitySupport",
  "localShoutout", "referrer",
] as const;
const OPTIONAL_CHOICE = { coffee: coffeeOptions, applicationContact: applicationContactOptions, heardAbout: heardOptions } as const;
const OPTIONAL_LISTS = { contactPreference: contactOptions, events: eventOptions } as const;
/** The answers today's form sends. Anything else is refused, not stored (the retired questions included). */
const ANSWER_KEYS: ReadonlySet<string> = new Set([
  ...OPTIONAL_TEXT, ...Object.keys(OPTIONAL_CHOICE), ...Object.keys(OPTIONAL_LISTS), "phone", "basedIn", "area", "plan", "connection", "role", "story", "industry", "otherIndustry",
  "communityGoals", "idealReferral", "memberSupport", "partner", "newsletter", "communityGuidelines", "signature", "date",
  "finalConfirmation",
]);
const PARTNER_KEYS: ReadonlySet<string> = new Set(["choice", "interest"]);
const NEWSLETTER_KEYS: ReadonlySet<string> = new Set(["subscribe", "emailConsent"]);
const INPUT_KEYS: ReadonlySet<string> = new Set(["email", "fullName", "neighborhood", "answers", "honeypot"]);
/** Said for a body no page of ours would send: a wrong type, an unknown key. */
export const NOT_FROM_THE_FORM = "Some answers didn’t come through as the form sends them. Please reload the page and try again.";

const fail = (message: string): never => {
  throw new Error(message);
};
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const onlyKeys = (value: Record<string, unknown>, known: ReadonlySet<string>) => {
  if (Object.keys(value).some((key) => !known.has(key))) fail(NOT_FROM_THE_FORM);
};

/** A trimmed answer, or undefined when it is blank or absent. No answer is longer than the form's longest field. */
function text(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") return fail(NOT_FROM_THE_FORM);
  const answer = value.trim();
  if (answer.length > LIMITS.text) fail(`Please keep each answer under ${LIMITS.text} characters.`);
  return answer || undefined;
}
/** An answer the form offers as a choice: one of `options`, or absent. */
function oneOf(value: unknown, options: readonly string[]): string | undefined {
  const answer = text(value);
  return answer === undefined || options.includes(answer) ? answer : fail(NOT_FROM_THE_FORM);
}
const required = (value: unknown, label: string): string => text(value) ?? fail(`Please answer “${label}”.`);

/** The non-blank choices, trimmed, or undefined when there are none. */
function list(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > 50) return fail(NOT_FROM_THE_FORM);
  const values = value.map(text).filter((v): v is string => v !== undefined);
  return values.length ? values : undefined;
}
/** The ticked boxes of a group, each one of the group's `options`. */
function choices(value: unknown, options: readonly string[]): string[] | undefined {
  const values = list(value);
  if (values?.some((v) => !options.includes(v))) fail(NOT_FROM_THE_FORM);
  return values;
}
const requiredChoices = (value: unknown, options: readonly string[], label: string): string[] =>
  choices(value, options) ?? fail(`Please choose at least one answer for “${label}”.`);

/** Drops keys whose value is undefined, so optional answers left blank are absent rather than null. */
const compact = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

/**
 * The one check of an application (audit A-24): the page runs it on what it read from the form, and the server runs it
 * on what arrived, whose answer is final. Returns the application trimmed, with blank optional answers left out; throws
 * an Error whose message names the first problem in the applicant's words. A key the form doesn't send is refused.
 */
export function checkApplication(input: unknown): ApplicationInput {
  if (!isRecord(input)) return fail(NOT_FROM_THE_FORM);
  onlyKeys(input, INPUT_KEYS);
  const a = input.answers;
  if (!isRecord(a)) return fail(NOT_FROM_THE_FORM);
  onlyKeys(a, ANSWER_KEYS);
  // Name the answer that is too long, so she can find it (the page's single-line fields have no limit of their own).
  const written: [string, unknown][] = [...Object.entries(a), ["partnerInterest", isRecord(a.partner) ? a.partner.interest : undefined]];
  for (const [key, value] of written) {
    if (typeof value === "string" && value.trim().length > LIMITS.text && key in LABEL) {
      fail(`Please keep “${LABEL[key as keyof typeof LABEL]}” under ${LIMITS.text} characters.`);
    }
  }

  const fullName = required(input.fullName, LABEL.fullName);
  if (fullName.length > LIMITS.fullName) fail(`Please keep your name under ${LIMITS.fullName} characters.`);
  const email = required(input.email, LABEL.email);
  if (email.length > LIMITS.email || !EMAIL.test(email)) fail("Please check “Email address”: it should look like name@example.com.");
  const area = AREAS.find((x) => x.name === a.area) ?? fail(`Please choose your area: ${AREAS.map((x) => x.name).join(", ")}.`);
  // A page from before the plan step sends none; one that sends a plan sends a real one.
  if (a.plan !== undefined && !isAppliedPlan(a.plan)) fail("Please choose your plan: Member or Business.");
  const neighborhood = required(input.neighborhood, LABEL.neighborhood);
  if (neighborhood.length > LIMITS.neighborhood) fail(`Please keep your location under ${LIMITS.neighborhood} characters.`);
  // The column and the answer are one question.
  if (text(a.basedIn) !== neighborhood) fail(NOT_FROM_THE_FORM);

  const industry = requiredChoices(a.industry, industryOptions, LABEL.industry);

  if (!isRecord(a.partner)) return fail(NOT_FROM_THE_FORM);
  onlyKeys(a.partner, PARTNER_KEYS);
  const choice = a.partner.choice;
  const partner: ApplicationAnswers["partner"] = choice === "yes" || choice === "maybe"
    ? { choice, interest: required(a.partner.interest, LABEL.partnerInterest) }
    : choice === "no" ? { choice: "no" } : fail(NOT_FROM_THE_FORM);

  if (!isRecord(a.newsletter)) return fail(NOT_FROM_THE_FORM);
  onlyKeys(a.newsletter, NEWSLETTER_KEYS);
  const newsletter: ApplicationAnswers["newsletter"] = a.newsletter.subscribe === true
    ? { subscribe: true, emailConsent: a.newsletter.emailConsent === true ? true : fail(`Please confirm: “${NEWSLETTER_CONSENT}”`) }
    : a.newsletter.subscribe === false ? { subscribe: false } : fail(NOT_FROM_THE_FORM);

  if (a.communityGuidelines !== true) fail("Please confirm each community guideline.");
  const date = typeof a.date === "string" ? a.date.trim() : a.date;
  if (date === undefined || date === null || date === "") fail(`Please answer “${LABEL.date}”.`);
  if (!isSigningDate(date)) fail(DATE_ERROR);

  const optional = Object.fromEntries([
    ...OPTIONAL_TEXT.map((k) => [k, text(a[k])]),
    ...Object.entries(OPTIONAL_CHOICE).map(([k, options]) => [k, oneOf(a[k], options)]),
    ...Object.entries(OPTIONAL_LISTS).map(([k, options]) => [k, choices(a[k], options)]),
  ]);
  const answers: ApplicationAnswers = compact({
    preferredName: optional.preferredName,
    pronouns: optional.pronouns,
    phone: required(a.phone, LABEL.phone),
    basedIn: neighborhood,
    area: area.name,
    plan: isAppliedPlan(a.plan) ? a.plan : undefined,
    connection: requiredChoices(a.connection, connectionOptions, area.connection),
    business: optional.business,
    role: required(a.role, LABEL.role),
    website: optional.website,
    instagram: optional.instagram,
    linkedin: optional.linkedin,
    otherProfile: optional.otherProfile,
    story: required(a.story, LABEL.story),
    industry,
    otherIndustry: industry.includes("Other") ? required(a.otherIndustry, LABEL.otherIndustry) : undefined,
    communityGoals: requiredChoices(a.communityGoals, communityOptions, LABEL.communityGoals),
    idealReferral: required(a.idealReferral, LABEL.idealReferral),
    communitySupport: optional.communitySupport,
    memberSupport: requiredChoices(a.memberSupport, supportOptions, LABEL.memberSupport),
    coffee: optional.coffee,
    contactPreference: optional.contactPreference,
    localShoutout: optional.localShoutout,
    events: optional.events,
    partner,
    newsletter,
    applicationContact: optional.applicationContact,
    communityGuidelines: true,
    heardAbout: optional.heardAbout,
    referrer: optional.referrer,
    signature: required(a.signature, LABEL.signature),
    date,
    finalConfirmation: a.finalConfirmation === true ? true : fail(`Please confirm: “${FINAL_CONFIRMATION}”`),
  } as ApplicationAnswers);

  if (new TextEncoder().encode(JSON.stringify(answers)).length > LIMITS.answersBytes) {
    fail("Your answers are a little too long to send. Please shorten your longest answers and try again.");
  }
  const honeypot = input.honeypot === undefined || typeof input.honeypot === "string" ? input.honeypot : fail(NOT_FROM_THE_FORM);
  return { email, fullName, neighborhood, answers, ...(honeypot ? { honeypot } : {}) };
}

/** Name of the hidden anti-spam field on /join; deliberately not a real application field. */
export const HONEYPOT = "fax-number";

/** Reads the /join form into what it sends, then runs the one check on it: the server runs the same. */
export function parseApplication(form: FormData): ApplicationInput {
  const one = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value : undefined;
  };
  const all = (name: string) => form.getAll(name).filter((v): v is string => typeof v === "string");
  const ticked = (name: string) => form.get(name) !== null;
  const partner = one("partner")?.trim();
  const accepted = all("guidelines");
  return checkApplication({
    email: one("email"),
    fullName: one("full-name"),
    neighborhood: one("neighborhood"),
    honeypot: one(HONEYPOT),
    answers: {
      preferredName: one("preferred-name"),
      pronouns: one("pronouns"),
      phone: one("phone"),
      basedIn: one("neighborhood"),
      area: areaById(one("area")?.trim())?.name,
      plan: one("plan")?.trim() as AppliedPlan | undefined,
      connection: all("connection"),
      business: one("business"),
      role: one("role"),
      website: one("website"),
      instagram: one("instagram"),
      linkedin: one("linkedin"),
      otherProfile: one("social"),
      story: one("story"),
      industry: all("industry"),
      otherIndustry: one("other-industry"),
      communityGoals: all("community-goals"),
      idealReferral: one("ideal-referral"),
      communitySupport: one("community-support"),
      memberSupport: all("member-support"),
      coffee: one("coffee"),
      contactPreference: all("contact-preference"),
      localShoutout: one("local-shoutout"),
      events: all("events"),
      partner: partner === "yes" || partner === "maybe" ? { choice: partner, interest: one("partner-interest") } : { choice: "no" },
      newsletter: one("newsletter")?.trim() === "yes" ? { subscribe: true, emailConsent: ticked("newsletter-consent") } : { subscribe: false },
      applicationContact: one("application-contact"),
      communityGuidelines: GUIDELINES.every((g) => accepted.includes(g)),
      heardAbout: one("heard"),
      referrer: one("referrer"),
      signature: one("signature"),
      date: one("date"),
      finalConfirmation: ticked("final-confirmation"),
    },
  });
}
