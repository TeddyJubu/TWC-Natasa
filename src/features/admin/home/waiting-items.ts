// The five queues as one list: what each line says, its order, and which one opens after a decision. No React here.
import type { useWaiting } from "@/features/admin/waiting";
import { INBOX_KINDS } from "@/features/contact/inbox-kinds";
import { interestOf } from "@/features/contact/schema";
import { conOf, conOfApplication } from "@/features/directory/people";
import { CONSTELLATIONS, type ConId } from "@/features/directory/constellations";
import type { AdminReview } from "@/features/member-links/queries";
import { reviewEntries } from "@/features/member-links/schema";
import { monthName, type AdminZoomHost } from "@/features/zoom/zoom";
import { formatDay, humanizeKey, isWaiting } from "../format";
import type { AdminApplication, AdminBooking, AdminMember, InboxMessage } from "../queries";

/** In the order of the filter pills. `noun` is the sentence's word for one, `what` a list that didn't load, `field` its colour. */
export const KINDS = {
  applications: { label: "Applications", noun: "application", what: "applications", field: "twc-c-blush" },
  inbox: { label: "Messages", noun: "message", what: "messages", field: "twc-c-lilac" },
  reviews: { label: "Member reviews", noun: "member review", what: "member reviews", field: "twc-c-lime" },
  bookings: { label: "Headshots", noun: "headshot request", what: "headshot requests", field: "twc-c-band-butter" },
  zoom: { label: "Zoom hosts", noun: "Zoom host request", what: "Zoom host requests", field: "twc-c-sky" },
} as const;
export type WaitingKind = keyof typeof KINDS;
export const KIND_LIST = Object.keys(KINDS) as WaitingKind[];
/** The order the sentence names them in. */
const SENTENCE: WaitingKind[] = ["inbox", "applications", "reviews", "bookings", "zoom"];

type Row =
  | { kind: "applications"; row: AdminApplication }
  | { kind: "inbox"; row: InboxMessage }
  | { kind: "reviews"; row: AdminReview }
  | { kind: "bookings"; row: AdminBooking }
  | { kind: "zoom"; row: AdminZoomHost };
export type WaitingItem = Row & {
  key: string;
  /** When it came, as an ISO date. */
  at: string;
  name: string;
  /** Her portrait, when she is a member with one. */
  face?: string;
  /** What it is, in a word or two ("Event idea"). */
  word: string;
  about: string;
  where: string | null;
  duplicate: boolean;
};

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const join = (...parts: unknown[]) => parts.filter((p): p is string => typeof p === "string" && !!p.trim()).map(oneLine).join(" · ");

/** "Astoria, Western Queens": the neighborhood, then its constellation where its name doesn't say it. */
function placeOf(hood: string | null | undefined, con: ConId | undefined): string | null {
  const name = CONSTELLATIONS.find((c) => c.id === con)?.name;
  return [hood, name !== hood && name].filter(Boolean).join(", ") || null;
}

function messageAbout(m: InboxMessage): string {
  if (m.kind === "contact") return join(m.topic, m.message);
  if (m.kind === "partnership") return join(m.business, interestOf(m.message) ?? humanizeKey(m.collaboration_type ?? "other"));
  return join(m.event_type, m.business, m.message);
}

/** What she wrote, her name and address aside; a review of ticked boxes alone says which. */
function reviewAbout(r: AdminReview): string {
  const entries = reviewEntries(r.answers).filter((e) => e.key !== "full_name" && e.key !== "email");
  const { other_note: note, business_practice: business, profession_role: role } = r.answers;
  return join(note) || join(business, role) || entries.map((e) => e.label).join(", ") || "No changes noted";
}

/** Everything that waits, longest first. `members` gives a headshot's name, and a member's face and place. */
export function waitingItems(lists: {
  applications?: AdminApplication[]; inbox?: InboxMessage[]; reviews?: AdminReview[]; bookings?: AdminBooking[]; zoom?: AdminZoomHost[];
}, members: { list?: AdminMember[]; failed: boolean }): WaitingItem[] {
  const people = new Map((members.list ?? []).map((m) => [m.id, m]));
  const person = (id: string | null) => {
    const m = id ? people.get(id) : undefined;
    return { face: m?.avatar_path ? `/media/avatars/${m.avatar_path}` : undefined, where: m?.neighborhood ? placeOf(m.neighborhood, conOf(m.neighborhood)) : null };
  };
  const unknown = members.list ? "Unknown member" : members.failed ? "Member name unavailable" : "Loading name…";
  const items: WaitingItem[] = [
    ...(lists.applications ?? []).filter(isWaiting).map((row): WaitingItem => ({
      kind: "applications", row, key: `applications:${row.id}`, at: row.created_at, name: row.full_name, word: "Application", face: person(row.user_id).face,
      about: join(row.answers.business, row.answers.role) || join(row.answers.business_practice) || join(row.answers.story) || "Wants to join",
      where: placeOf(row.neighborhood, conOfApplication(row.answers.area, row.neighborhood)), duplicate: row.duplicate !== null,
    })),
    ...(lists.inbox ?? []).filter((m) => m.status === "new").map((row): WaitingItem => ({
      kind: "inbox", row, key: `inbox:${row.id}`, at: row.created_at, name: row.name, word: INBOX_KINDS[row.kind]?.title ?? "Message",
      about: messageAbout(row), where: row.constellation, duplicate: false,
    })),
    ...(lists.reviews ?? []).map((row): WaitingItem => ({
      kind: "reviews", row, key: `reviews:${row.id}`, at: row.created_at, name: row.full_name || "Unnamed member", word: "Member review",
      about: reviewAbout(row), ...person(row.member_id), duplicate: false,
    })),
    ...(lists.bookings ?? []).filter((b) => b.status === "requested").map((row): WaitingItem => ({
      kind: "bookings", row, key: `bookings:${row.id}`, at: row.created_at, name: people.get(row.user_id)?.full_name || unknown, word: "Headshot",
      about: join(formatDay(row.preferred_date), row.preferred_time), ...person(row.user_id), duplicate: false,
    })),
    ...(lists.zoom ?? []).filter((z) => z.status === "requested").map((row): WaitingItem => ({
      kind: "zoom", row, key: `zoom:${row.id}`, at: new Date(row.createdAt).toISOString(), name: row.name, word: "Zoom host",
      about: join(row.topic, monthName(row.month)), ...person(row.userId), duplicate: false,
    })),
  ];
  return items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.key.localeCompare(b.key));
}

/** How long it has waited, by the calendar's days: "Today", "1 day", "12 days", "3 weeks", "4 months". */
export function waited(at: string, now = new Date()): string {
  const midnight = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((midnight(now) - midnight(new Date(at))) / 86_400_000);
  if (!(days > 0)) return "Today";
  const [n, unit] = days < 14 ? [days, "day"] : days < 60 ? [Math.floor(days / 7), "week"] : [Math.floor(days / 30), "month"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/** What opens once `gone` has left `was`: the one that followed it, else the one before it, else the first of `now`. */
export function nextOpen(was: string[], gone: string | null, now: string[]): string | null {
  const at = gone === null ? -1 : was.indexOf(gone);
  const near = at < 0 ? [] : [...was.slice(at + 1), ...was.slice(0, at).reverse()];
  return near.find((key) => now.includes(key)) ?? now[0] ?? null;
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
export const listOf = (items: string[], word: string) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} ${word} ${items.at(-1)}` : items[0] ?? "");

/** What waits, in one sentence. A list that hasn't loaded, or couldn't, is never read as nothing waiting. */
export function waitingSentence({ counts, ...lists }: ReturnType<typeof useWaiting>): string {
  const found = SENTENCE.flatMap((kind) => (counts[kind] ? [[counts[kind], KINDS[kind].noun] as const] : []));
  if (SENTENCE.some((kind) => lists[kind].isPending)) return "Checking what’s waiting…";
  // "1 message is waiting", but "2 messages are" and "1 message and 1 application are".
  if (found.length) return `${listOf(found.map(([n, noun]) => plural(n, noun)), "and")} ${found.length === 1 && found[0]![0] === 1 ? "is" : "are"} waiting on you.`;
  return SENTENCE.some((kind) => lists[kind].isError) ? "Some of this couldn’t load, so there may be more waiting." : "Nothing is waiting on you.";
}
