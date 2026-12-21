// Server-only: what Eve knows about the admin area itself: its pages and their addresses, which optional features are
// on, and the alert emails the app sent the admins. Reads only, each behind requireAdmin like every operation.
import { ADMIN_AREAS, ADMIN_SECTIONS, type AdminSection } from "@/app/layout/shell-nav";
import { pageName, type HomePage } from "@/features/admin/home/pages";
import { DEFAULTS, groupOf, isAdminGroup } from "@/features/notifications/catalogue";
import { aiHelperOn } from "@/server/ai";
import { beehiivConfigured } from "@/server/beehiiv";
import { eveWritesOn, sitePinOn, weeklyEmailOn } from "@/server/config";
import type { Ctx } from "@/server/context.server";
import { readLook } from "@/server/email-layout";
import { gmailOn } from "@/server/gmail";
import { requireAdmin } from "@/server/guard";
import { clubInbox, newNotificationsOn } from "@/server/notify";
import { pushOn } from "@/server/push";
import { paymentsEnabled } from "@/server/stripe.server";
import { read, type EveOperation } from "../define.server";

// ---------- the page map ----------

/**
 * What each admin page is for and, in `hers`, what only the admin can do there. A page added to the navigation without
 * a line here doesn't typecheck. `search`: the page has a search box, which `?q=` fills (site.test.ts reads the route).
 */
export const PAGE_NOTES: Record<HomePage, { purpose: string; hers?: string; search?: true }> = {
  inbox: { purpose: "Contact messages, partnership inquiries, event ideas and offers to host.", search: true },
  mail: { purpose: "The club’s Gmail: read, answer, write and file mail.", hers: "Connect or disconnect Gmail (Google’s own consent screen), and press Download on an attachment (offer_download puts its download card in her chat)." },
  automations: { purpose: "Emails that send themselves, each with its steps, the people in it and its settings.", hers: "Switch an automation on or off, add members to one, send a test email." },
  applications: { purpose: "Everyone who asked to join: approve, decline, notes and contact log.", hers: "Press Download for the applications CSV (offer_download puts its download card in her chat).", search: true },
  reviews: { purpose: "Members’ answers to their review links, to apply and mark handled." },
  bookings: { purpose: "Headshot sessions members asked for, to confirm, decline or refund." },
  members: { purpose: "Every member: standing, tier, neighborhood, badges, notes, review and Spotlight links.", hers: "Press Download for the members CSV (offer_download puts its download card in her chat).", search: true },
  photos: { purpose: "Members’ portraits.", hers: "Upload portraits, several at once or one person’s." },
  newsletter: { purpose: "Who is on the newsletter list, read-only.", hers: "Nothing is sent from here: the newsletter is written and sent in Beehiiv itself.", search: true },
  highlights: { purpose: "Monday Highlights: the member picked for each Monday and the facts to copy." },
  spotlight: { purpose: "Answers to the weekly Spotlight." },
  question: { purpose: "The weekly Lexicon question, this week’s and later ones." },
  guests: { purpose: "The waiver an invited guest accepts; while it is empty, Bring a guest is off everywhere." },
  events: { purpose: "The club’s calendar: every event, upcoming and past.", hers: "Upload an event’s cover on the event’s own page." },
  appointments: { purpose: "Bookable appointments: who booked, and the types people can book." },
  zoom: { purpose: "Members who asked to host one of the club’s Zooms, to confirm or decline." },
  neighborhoods: { purpose: "The neighborhoods members choose from, with their colours and logos.", hers: "Upload a neighborhood’s logo." },
  activity: { purpose: "Everything admins and the site have recorded, newest first; it can’t be edited.", search: true },
  forms: { purpose: "The club’s forms, built-in and custom: whether each is open, its wording, questions and answers.", hers: "Press Download for a form’s answers as a CSV, on that form’s own page (offer_download puts its download card in her chat)." },
};

/** The tabs of a form's and an automation's page, and the built-in forms (site.test.ts holds them to the pages' own lists). */
export const FORM_TABS = ["answers", "questions", "settings"] as const;
export const AUTOMATION_TABS = ["build", "runs", "settings"] as const;
export const BUILT_IN_FORMS = ["application", "review", "contact", "partnership", "newsletter"] as const;

/** The addresses that take an id or an option; `<…>` is what to fill in. */
export const RECORD_PAGES = [
  { name: "One event", address: "/admin/events/<uid>", purpose: "Change, publish or cancel it and see its RSVPs. uid: from list_events.", hers: "Upload its cover; press Download for its RSVPs as a CSV (offer_download puts its download card in her chat)." },
  { name: "New event", address: "/admin/events/new", purpose: "An empty event to fill in; /admin/events/new?from=<uid> starts it as a copy of that event." },
  { name: "One form", address: "/admin/forms/<id>", purpose: `Its answers, questions and settings; ?tab=${FORM_TABS.join(", ?tab=")} opens one. id: from list_forms, or a built-in form’s name (${BUILT_IN_FORMS.join(", ")}), which has no tabs.`, hers: "Press Download for its answers as a CSV (offer_download puts its download card in her chat)." },
  { name: "One automation", address: "/admin/automations/<id>", purpose: `Its builder, people and settings; ?tab=${AUTOMATION_TABS.join(", ?tab=")} opens one. id: from list_automations.`, hers: "Switch it on or off, add members, send a test email." },
];

/** Pages outside /admin for what an admin does herself. */
const OTHER_PAGES = [
  { name: "Chat rooms", address: "/rooms", purpose: "The constellations’ chat rooms: reading, writing and removing a message are hers there." },
  { name: "An event’s public page", address: "/events/<slug>", purpose: "What members and visitors see. A member invites her guest here, under Bring a guest, while the guest waiver is set." },
  { name: "Her profile", address: "/admin#your-profile", purpose: "Her own details, sign-in and settings, on Home under the club." },
  { name: "Her notifications", address: "/account/notifications", purpose: "What the club emails her, her bell and push." },
];

const address = (page: HomePage) => `/admin/${page}`;
const row = (page: HomePage, area: string | null) => {
  const { purpose, hers, search } = PAGE_NOTES[page];
  return { name: pageName(page), address: address(page), ...(area && area !== pageName(page) ? { area } : {}), purpose, ...(hers ? { hers } : {}), ...(search ? { search: `${address(page)}?q=<words>` } : {}) };
};

/** Every admin page from the navigation's own list, so a page added there is here too. Mail has no page while Gmail is off. */
function adminPages({ db, actor }: Ctx) {
  requireAdmin(db, actor);
  const inAreas = new Set<AdminSection>(ADMIN_AREAS.flatMap((a) => a.sections));
  const pages = [
    ...ADMIN_AREAS.flatMap((a) => [...(a.forms ? ["forms" as const] : []), ...a.sections].map((p) => row(p, a.label))),
    ...ADMIN_SECTIONS.filter((s) => !inAreas.has(s)).map((s) => row(s, null)),
  ];
  return {
    searching: "Where a page has `search`, `?q=` opens it already searched: URL-encode the words (a space is %20), at most 200 characters.",
    pages: [{ name: "Home", address: "/admin", purpose: "What waits on an admin, and a search across the sections." }, ...pages.filter((p) => p.address !== "/admin/mail" || gmailOn())],
    records: RECORD_PAGES,
    elsewhere: OTHER_PAGES,
  };
}

// ---------- what is on ----------

/** Each optional feature and whether this server has it on: the label is fixed here and `on` is a boolean, nothing else. */
function siteStatus({ db, actor }: Ctx): { feature: string; label: string; on: boolean }[] {
  requireAdmin(db, actor);
  return [
    { feature: "payments", label: "Payments (Stripe)", on: paymentsEnabled() },
    { feature: "gmail", label: "Admin Mail (Gmail) is set up", on: gmailOn() },
    { feature: "ai_helper", label: "AI writing helper", on: aiHelperOn() },
    { feature: "beehiiv", label: "Beehiiv newsletter sign-ups", on: beehiivConfigured() },
    { feature: "push", label: "Browser push notifications", on: pushOn() },
    { feature: "weekly_email", label: "Monday email with the weekly question", on: weeklyEmailOn() },
    { feature: "new_notifications", label: "New notifications and the daily and weekly summaries", on: newNotificationsOn() },
    { feature: "site_pin", label: "Private-preview PIN in front of the site", on: sitePinOn() },
    { feature: "eve_writes", label: "Changes through Eve", on: eveWritesOn() },
  ];
}

// ---------- the alerts the app sent the admins ----------

const MAX_ALERTS = 200;
const MAX_TEXT = 1_500;
const WHY: Record<string, string> = {
  "not-configured": "Email sending isn’t set up on this server.",
  "send-failed": "The mail service didn’t take it.",
  "lease-expired": "The server stopped while sending it.",
  "recipient-cap": "That address had already had its day’s limit of mail.",
  suppressed: "The mail service no longer sends to that address.",
};
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

/**
 * Whether a text may hold a token or a one-time link: any link with a query or a fragment (an admin's own copy ends with
 * her unsubscribe link), or a long unbroken run of token characters other than a record's id. It errs on withholding.
 */
export const mayHoldToken = (text: string): boolean =>
  /\/\S*[?#]\S/.test(text) || /\bunsubscribe\b/i.test(text) || (text.match(/[\w-]{32,}/g) ?? []).some((run) => !UUID.test(run));

type AlertRow = { recipient: string; subject: string; body: string; status: string; last_error: string | null; look: string; created_at: number };

/** The alert emails still in the outbox (a finished row is kept 30 days), newest first, one per copy; never an address. */
function adminAlerts({ db, actor }: Ctx) {
  requireAdmin(db, actor);
  const inbox = new Set(clubInbox().map((a) => a.toLowerCase()));
  const rows = db.prepare(`select recipient, subject, body, status, last_error, look, created_at from outbox
    where kind = 'email' and json_valid(look) and json_extract(look, '$.kind') like 'admin.%' order by created_at desc, id desc limit ?`).all(MAX_ALERTS) as AlertRow[];
  return rows.flatMap((r) => {
    const kind = readLook(r.look)?.kind;
    if (!kind || !isAdminGroup(groupOf(kind))) return [];
    const failed = r.status === "failed" || r.status === "capped";
    const withheld = mayHoldToken(r.body);
    return [{
      subject: r.subject,
      at: new Date(r.created_at).toISOString(),
      kind,
      group: DEFAULTS[groupOf(kind)].label,
      to: inbox.has(r.recipient) ? "the club inbox" : "an admin",
      state: r.status === "sent" ? "delivered" : failed ? "failed" : "waiting",
      ...(r.last_error && r.status !== "sent" ? { why: WHY[r.last_error] ?? "It couldn’t be sent." } : {}),
      text: withheld ? null : r.body.length > MAX_TEXT ? `${r.body.slice(0, MAX_TEXT)}…` : r.body,
      ...(withheld ? { textNote: "Not shown: it holds a personal link." } : {}),
    }];
  });
}

export const SITE_OPS: Record<string, EveOperation> = {
  list_admin_pages: read("site", "List every admin page: its address, what it is for, what only the admin can do there, and how to open one already searched", "{}", (c) => adminPages(c)),
  get_site_status: read("site", "Show which optional features are on or off (payments, Gmail, AI helper, Beehiiv, push, weekly email, new notifications, the site PIN, Eve's changes)", "{}", (c) => siteStatus(c)),
  list_admin_alerts: read("site", "List the alert emails the app sent the admins in about the last 30 days, newest first: delivered (the mail service took it), failed or waiting", "{}", (c) => adminAlerts(c)),
};
