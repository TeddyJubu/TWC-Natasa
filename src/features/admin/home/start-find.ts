// What the finder finds (start-finder.tsx): people, events and admin pages, best match first. People are matched as their
// own page matches them (matchesSearch on the same fields), so whoever is found here is found again where she opens.
import { ADMIN_AREAS } from "@/app/layout/shell-nav";
import type { AdminCalEvent } from "@/features/cal/types";
import { formatDay } from "@/features/cal/time";
import { isWaiting, matchesSearch } from "../format";
import type { AdminApplication, AdminMember, ImportedMember } from "../queries";
import { pageName, type HomePage } from "./pages";

/** Where a result leads: an admin page, with its search filled in when `q` is given, or an event's own page. */
export type Goes = { page: HomePage | "account"; q?: string } | { event: string };
export type Hit = { key: string; name: string; note: string; goes: Goes };
export type HitGroup = { label: string; hits: Hit[] };
/** Someone the finder knows: `kind` says what she is to the club. */
export type Person = { key: string; name: string; email: string; business: string; place: string; kind: string; also: string; page: "members" | "applications" };

/** What else people call each page. */
const WORDS: Record<HomePage | "account", string> = {
  inbox: "messages contact partnership partners press ideas questions",
  mail: "email emails gmail letters write send reply",
  automations: "email emails mail automatic welcome reminder",
  applications: "applicants join joining requests approve decline new",
  members: "people person profiles directory everyone list tiers",
  photos: "pictures portraits images headshots",
  newsletter: "subscribers beehiiv letter list",
  highlights: "pick feature week instagram",
  neighborhoods: "areas places map constellations colors colours logos",
  events: "calendar gatherings rsvps tickets parties",
  appointments: "bookings calls meetings times",
  bookings: "photographer sessions portraits",
  zoom: "video calls online meetings",
  forms: "surveys questionnaires sign-ups questions answers",
  reviews: "feedback updates answers profile",
  spotlight: "interviews features",
  question: "lexicon ask prompt",
  guests: "bring invite terms rules",
  activity: "log history changes audit",
  account: "my account password settings sign-in me",
};
/** The pages she would use most, offered before she types. */
const USUAL: HomePage[] = ["applications", "members", "events", "inbox", "photos", "question"];

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const wordsOf = (s: string) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Every word of `query` begins a word of `text`. */
const begins = (text: string, query: string) => {
  const all = wordsOf(text), typed = wordsOf(query);
  return typed.length > 0 && typed.every((q) => all.some((w) => w.startsWith(q)));
};
/** 0: the name begins so; 1: words in the name do; 2: something else about it does, or the middle of a word. */
const rank = (name: string, query: string) => (fold(name).startsWith(fold(query).trim()) ? 0 : begins(name, query) ? 1 : 2);

const PAGES: (HomePage | "account")[] = [...ADMIN_AREAS.flatMap((a): HomePage[] => [...(a.forms ? ["forms" as const] : []), ...a.sections]), "activity", "account"];
const nameOf = (page: HomePage | "account") => (page === "account" ? "Your profile" : pageName(page));
/** A page under the area it sits in, unless that says nothing more. */
function pageHit(page: HomePage | "account"): Hit {
  const name = nameOf(page), area = ADMIN_AREAS.find((a) => (page === "forms" ? a.forms : a.sections.some((s) => s === page)))?.label;
  return { key: `page:${page}`, name, note: area && area !== name ? area : "", goes: { page } };
}
export const usualPages = (): HitGroup[] => [{ label: "Pages", hits: USUAL.map(pageHit) }];

const KIND: Record<AdminMember["status"], string> = { approved: "Member", pending: "Pending", declined: "Declined" };

/** Everyone there is to find, by name: every profile, those on file from the old site, and whoever still waits to join (once, as the applicant). */
export function peopleOf(members: AdminMember[] = [], imported: ImportedMember[] = [], applications: AdminApplication[] = []): Person[] {
  const waiting = [...new Map(applications.filter(isWaiting).map((a) => [a.email.toLowerCase(), a])).values()];
  const applied = new Set(waiting.map((a) => a.user_id));
  return [
    ...waiting.map((a): Person => ({
      key: `applicant:${a.id}`, name: a.full_name, email: a.email, business: typeof a.answers.business === "string" ? a.answers.business : "",
      place: a.neighborhood, kind: "Wants to join", also: "", page: "applications",
    })),
    ...members.filter((m) => !(m.status === "pending" && applied.has(m.id))).map((m): Person => ({
      key: `member:${m.id}`, name: m.full_name, email: m.email ?? "", business: m.business, place: m.neighborhood ?? "", kind: m.draft ? "Draft account" : KIND[m.status], also: m.applicationEmail ?? "", page: "members",
    })),
    ...imported.map((m): Person => ({
      key: `imported:${m.id}`, name: m.full_name, email: m.email, business: m.business, place: m.neighborhood ?? "", kind: "Not signed up yet", also: "", page: "members",
    })),
  ].sort((a, b) => a.name.localeCompare(b.name));
}

/** A person's line: what she is, then her business or neighborhood, or the address when that is what matched. */
function personHit(p: Person, query: string): Hit {
  const seen = matchesSearch(query, [p.name, p.business]);
  const address = matchesSearch(query, [p.name, p.business, p.email]) ? p.email : p.also;
  return {
    key: p.key, name: p.name.trim() || "Unnamed member", note: [p.kind, seen ? p.business || p.place : address].filter(Boolean).join(", "),
    goes: { page: p.page, q: p.name.trim() || p.email },
  };
}
const eventHit = (e: AdminCalEvent): Hit => ({
  key: `event:${e.uid}`, name: e.title, goes: { event: e.uid },
  note: [formatDay({ iso: e.startTime, timeZone: e.timeZone }), e.status === "CANCELLED" ? "cancelled" : e.visibility === "draft" ? "draft" : ""].filter(Boolean).join(", "),
});

/** How many of each group show; past that a last line leads to the page with all of them. */
export const SHOWN = 6;

/** What `query` finds, each group's best first, and the group with the best match above the others. */
export function find(query: string, { people, events, mailOn }: { people: Person[]; events: AdminCalEvent[]; mailOn: boolean }): HitGroup[] {
  const group = <T,>(label: string, found: T[], name: (item: T) => string, hit: (item: T) => Hit, rest?: Hit) => {
    const ranked = found.map((item) => ({ item, at: rank(name(item), query) })).sort((a, b) => a.at - b.at);
    const hits = ranked.slice(0, SHOWN).map((r) => hit(r.item));
    return { label, hits: rest && found.length > SHOWN ? [...hits, rest] : hits, best: ranked[0]?.at };
  };
  const pages = PAGES.filter((p) => (p !== "mail" || mailOn) && begins(`${nameOf(p)} ${WORDS[p]}`, query));
  return [
    group("People", people.filter((p) => matchesSearch(query, [p.name, p.email, p.also, p.business])), (p) => p.name, (p) => personHit(p, query),
      { key: "more:people", name: "Every match in All members", note: "", goes: { page: "members", q: query.trim() } }),
    group("Events", events.filter((e) => matchesSearch(query, [e.title])), (e) => e.title, eventHit, { key: "more:events", name: "All events", note: "", goes: { page: "events" } }),
    group("Pages", pages, nameOf, pageHit),
  ].filter((g) => g.hits.length > 0).sort((a, b) => a.best! - b.best!);
}
