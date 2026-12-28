// Eve's lists of applications, members, billing standings and personal links: the admin pages' own reads, filtered by
// the pages' own rules before anything is paged (shapeRead), in compact rows whose every field is named here. The rest
// of one record is get_application's and get_member's.
import type { Ctx } from "@/server/context.server";
import { AccessError } from "@/server/guard";
import { bad, isObject, str } from "@/server/validate";
import * as admin from "@/features/admin/admin.server";
import { newestByUser } from "@/features/admin/format";
import { APPLICATION_STATUSES, applicationMatches, conMatches, conOfMember, NO_CON, planMatches } from "@/features/admin/kit-shared";
import { adminStandings, type BillingStanding } from "@/features/admin/standing.server";
import { failedBillingJobs } from "@/features/billing/jobs.server";
import { PLAN_KEYS } from "@/features/billing/plans";
import { formatPrice } from "@/features/billing/price";
import { CONSTELLATIONS, conName, type ConId } from "@/features/directory/constellations";
import { conOfApplication } from "@/features/directory/people";
import { TIERS } from "@/features/lexicon/prompts";
import { reviewLinkStates } from "@/features/member-links/member-links.server";
import { isAppliedPlan } from "@/features/membership/plans";
import { LIVE } from "@/features/billing/sync.server";
import { read, type EveOperation } from "../define.server";

type In = Record<string, unknown>;
const oneOfText = (values: readonly string[]) => values.map((v) => `"${v}"`).join(" | ");

/** A read's filters: an object of only the keys it takes, since a filter that was passed over would answer with the whole list. */
function filters(input: unknown, keys: readonly string[]): In {
  if (input === undefined || input === null) return {};
  if (!isObject(input)) throw bad("filters");
  for (const key of Object.keys(input)) if (!keys.includes(key)) throw new AccessError(`This list has no “${key}” filter. It takes: ${keys.join(", ")}.`, 400);
  return input;
}
/** One of the named choices; "" when the filter isn't set (the pages' "any"). */
function choice(value: unknown, values: readonly string[], what: string): string {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string" || !values.includes(value)) throw new AccessError(`“${what}” is one of: ${values.join(", ")}.`, 400);
  return value;
}
function flag(value: unknown, what: string): boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") throw new AccessError(`“${what}” is true or false.`, 400);
  return value;
}
/** A constellation by its id or its name, or "none". */
function constellation(value: unknown): string {
  const wanted = typeof value === "string" ? value.trim().toLowerCase() : value;
  const found = CONSTELLATIONS.find((c) => c.id === wanted || c.name.toLowerCase() === wanted);
  return found ? found.id : choice(wanted, [...CONSTELLATIONS.map((c) => c.id), NO_CON], "constellation");
}
const CONSTELLATION = `constellation?: ${oneOfText([...CONSTELLATIONS.map((c) => c.id), NO_CON])} (${CONSTELLATIONS.map((c) => `${c.id}: ${c.name}`).join(", ")})`;
const named = (con: ConId | undefined) => (con ? conName(con) : null);
/** A neighborhood's name, whatever its case; "none" finds those with none. */
function inNeighborhood(value: unknown): (hood: string | null) => boolean {
  if (value === undefined || value === null || value === "") return () => true;
  const wanted = str(value, "neighborhood", 200).trim().toLowerCase();
  return (hood) => (wanted === "none" ? !hood?.trim() : hood?.trim().toLowerCase() === wanted);
}
const PLAN = ["member", "business", "none"] as const;
const planOf = (answers: admin.AdminApplication["answers"] | undefined) => (isAppliedPlan(answers?.plan) ? answers.plan : null);
const text = (value: unknown) => (typeof value === "string" ? value : "");
const iso = (ms: number | null | undefined) => (typeof ms === "number" ? new Date(ms).toISOString() : null);

const applicationRow = (a: admin.AdminApplication) => ({
  id: a.id, user_id: a.user_id, full_name: a.full_name, email: a.email, status: a.status, closed_as_duplicate: a.closed_as !== null, possible_duplicate: a.duplicate,
  plan: planOf(a.answers), neighborhood: a.neighborhood, constellation: named(conOfApplication(a.answers.area, a.neighborhood)),
  business: text(a.answers.business), role: text(a.answers.role), card: a.card, has_photo: a.photo_path !== null, created_at: a.created_at, reviewed_at: a.reviewed_at,
});

function listApplications(c: Ctx, input: unknown) {
  const all = admin.adminApplications(c);
  const i = filters(input, ["status", "plan", "neighborhood", "constellation"]);
  const status = choice(i.status, APPLICATION_STATUSES, "status");
  const plan = choice(i.plan, PLAN, "plan");
  const con = constellation(i.constellation);
  const hood = inNeighborhood(i.neighborhood);
  return all.filter((a) => applicationMatches(a, status) && planMatches(a, plan) && hood(a.neighborhood) && conMatches(conOfApplication(a.answers.area, a.neighborhood), con)).map(applicationRow);
}

/** One application whole: its compact row, every answer she gave, and who decided or closed it. */
function getApplication(c: Ctx, input: unknown) {
  const all = admin.adminApplications(c);
  const id = str(isObject(input) ? input.id : undefined, "application", 64);
  const a = all.find((row) => row.id === id);
  if (!a) throw new AccessError("That application wasn’t found.", 404);
  return { ...applicationRow(a), answers: a.answers, reviewed_by: a.reviewed_by, closed_at: a.closed_at, closed_by: a.closed_by, awaits_account: a.awaits_account };
}

/** Every member with her newest application and her stored standing, as All members reads them. */
function members(c: Ctx) {
  const all = admin.adminMembers(c);
  const newest = newestByUser(admin.adminApplications(c));
  const standings = adminStandings(c);
  return all.map((m) => ({ m, application: newest.get(m.id), standing: standings[m.id] as BillingStanding | undefined }));
}
const conOf = ({ m, application }: ReturnType<typeof members>[number]) => conOfMember(m.neighborhood, application?.answers.area);
const memberRow = (entry: ReturnType<typeof members>[number]) => {
  const { m, application, standing } = entry;
  return {
    id: m.id, full_name: m.full_name, email: m.email, application_email: m.applicationEmail, status: m.status, draft_account: !!m.draft,
    tier: m.tier, tier_source: standing?.tierSource ?? null, founding_cohort: standing?.cohort ?? null, nonprofit_verified_at: standing?.nonprofitVerifiedAt ?? null,
    plan: planOf(application?.answers), neighborhood: m.neighborhood, constellation: named(conOf(entry)),
    business: m.business, role_title: m.role_title, specialty: m.specialty, listed: m.directory_visible, has_photo: m.avatar_path !== null,
    founding: m.founding, ambassador: m.ambassador, awarded: m.awarded, admin: m.admin, catalogue_number: m.catalogue_number, member_since: m.member_since,
    waiting_photos: m.waiting_photos.map((p) => ("imported" in p ? { imported: p.imported } : { application: p.application })),
  };
};

function listMembers(c: Ctx, input: unknown) {
  const all = members(c);
  const i = filters(input, ["status", "plan", "neighborhood", "constellation", "tier", "listed", "hasPhoto"]);
  const status = choice(i.status, ["pending", "approved", "declined"], "status");
  const plan = choice(i.plan, PLAN, "plan");
  const tier = choice(i.tier, TIERS, "tier");
  const con = constellation(i.constellation);
  const hood = inNeighborhood(i.neighborhood);
  const listed = flag(i.listed, "listed");
  const hasPhoto = flag(i.hasPhoto, "hasPhoto");
  return all.filter((entry) => {
    const { m, application } = entry;
    return (!status || m.status === status) && (!tier || m.tier === tier) && (!plan || (planOf(application?.answers) ?? "none") === plan)
      && hood(m.neighborhood) && conMatches(conOf(entry), con) && (listed === undefined || m.directory_visible === listed) && (hasPhoto === undefined || (m.avatar_path !== null) === hasPhoto);
  }).map(memberRow);
}

/** One member whole: her compact row and the rest of what her profile and account hold. */
function getMember(c: Ctx, input: unknown) {
  const all = members(c);
  const id = str(isObject(input) ? input.id : undefined, "member", 64);
  const entry = all.find(({ m }) => m.id === id);
  if (!entry) throw new AccessError("That member wasn’t found.", 404);
  const { m, application } = entry;
  return {
    ...memberRow(entry), bio: m.bio, looking_for: m.looking_for, currently: m.currently, website: m.website, public_profile: m.public_profile,
    newsletter: m.newsletter, applications: m.applications, newest_application: application?.id ?? null, created_at: m.created_at, updated_at: m.updated_at,
  };
}

const NO_SUBSCRIPTION = "none";
function listStandings(c: Ctx, input: unknown) {
  const standings = adminStandings(c);
  const i = filters(input, ["plan", "status", "pastDue"]);
  const plan = choice(i.plan, [...PLAN_KEYS, NO_SUBSCRIPTION], "plan");
  const status = choice(i.status, [...LIVE, NO_SUBSCRIPTION], "status");
  const pastDue = flag(i.pastDue, "pastDue");
  return admin.adminMembers(c).flatMap((m) => {
    const s = standings[m.id];
    if (!s) return [];
    const sub = s.subscription;
    if ((plan && (sub?.plan ?? NO_SUBSCRIPTION) !== plan) || (status && (sub?.status ?? NO_SUBSCRIPTION) !== status)
      || (pastDue !== undefined && (sub?.status === "past_due") !== pastDue)) return [];
    return [{
      id: m.id, full_name: m.full_name, email: m.email, membership: m.status, tier: s.tier, tier_source: s.tierSource, founding_cohort: s.cohort, nonprofit_verified_at: s.nonprofitVerifiedAt,
      plan: sub?.plan ?? null, status: sub?.status ?? null, past_due: sub?.status === "past_due", price: sub && s.price ? formatPrice(s.price) : null,
      period_end: iso(sub?.periodEnd), cancel_at: iso(sub?.cancelAt), paid_at: iso(sub?.paidAt), paid_cents: sub?.paidCents ?? null, refundable_until: iso(sub?.refundableUntil),
      refund_pending: sub?.refundPending ?? false, cancel_pending: sub?.cancelPending ?? false, sync_pending: s.syncPending, business_trial_until: s.trial?.until ?? null,
    }];
  });
}

const PURPOSES = ["review", "spotlight"] as const;
const LINK_STATES = ["active", "used", "expired"] as const;
function listLinks(c: Ctx, input: unknown) {
  const i = filters(input, ["purpose", "state"]);
  const purpose = choice(i.purpose, PURPOSES, "purpose") || "review";
  const state = choice(i.state, LINK_STATES, "state");
  const names = new Map(admin.adminMembers(c).map((m) => [m.id, m.full_name]));
  return Object.entries(reviewLinkStates(c, { purpose })).filter(([, link]) => !state || link.state === state)
    .map(([id, link]) => ({ id, full_name: names.get(id) ?? "", purpose, state: link.state, created_at: link.created_at, expires_at: link.expires_at, used_at: link.used_at }))
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
}

const STANDING = "tier, tier_source (admin or payment), founding_cohort, nonprofit_verified_at";
export const PEOPLE_LISTS: Record<string, EveOperation> = {
  list_members: read("people", "List members", `{ status?: "pending" | "approved" | "declined", plan?: ${oneOfText(PLAN)} (the plan on her newest application; what she pays for is list_member_standings), neighborhood?: its name or "none", ${CONSTELLATION}, tier?: ${oneOfText(TIERS)}, listed?: boolean (her choice to be in the directory), hasPhoto?: boolean }. Each row: id, names, emails, status, ${STANDING}, plan, neighborhood, constellation, business, role_title, specialty, listed, has_photo, badges, waiting_photos. The rest is get_member's`, listMembers),
  get_member: read("people", "Show one member's whole record", "{ id } (from list_members): her row there and her bio, looking_for, currently, website, newsletter and newest_application", getMember),
  list_applications: read("people", "List applications", `{ status?: ${oneOfText(APPLICATION_STATUSES)} (pending leaves out those closed as duplicates; duplicate: possible ones), plan?: ${oneOfText(PLAN)}, neighborhood?: its name or "none", ${CONSTELLATION} }. Each row: id, user_id (her account), name, email, status, closed_as_duplicate, possible_duplicate, plan, neighborhood, constellation, business, role, card, has_photo, dates. Her answers are get_application's`, listApplications),
  get_application: read("people", "Show one application with every answer", "{ id } (from list_applications)", getApplication),
  list_member_standings: read("membership", "List members' billing standing: tier, subscription, price and dates", `{ plan?: ${oneOfText([...PLAN_KEYS, NO_SUBSCRIPTION])} (the plan she pays for), status?: ${oneOfText([...LIVE, NO_SUBSCRIPTION])} (her subscription's), pastDue?: boolean (a payment failed and Stripe is still trying) }. Each row: id, name, email, membership, ${STANDING}, plan, status, past_due, price, period_end, cancel_at, paid_at, paid_cents, refundable_until, refund_pending, cancel_pending, sync_pending, business_trial_until`, listStandings),
  list_personal_link_states: read("people", "List the members who have had a personal review or Spotlight link, and its state", `{ purpose?: ${oneOfText(PURPOSES)} (review when left out), state?: ${oneOfText(LINK_STATES)} }. Each row: id (hers), full_name, purpose, state, created_at, expires_at, used_at; never the link itself`, listLinks),
  list_failed_billing_jobs: read("payments", "List the billing jobs that gave up (a start, a cancellation, a refund or a sync with Stripe)", "{}. Newest first; each row: id, kind, member_id, full_name, code (why), tries, created_at, failed_at. Nothing here retries one", failedBillingJobs),
};
