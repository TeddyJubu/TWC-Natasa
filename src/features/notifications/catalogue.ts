// The notifications catalogue (TWCN-19; docs/agents/notifications.md): every group a member or an admin sees on
// Account → Notifications, every kind of notification the site sends and the group it belongs to, and the ONE default
// table both the preferences page and the senders read (notify.ts on the server, the page through prefs.server.ts).
// Client-safe: no server import. Changing a default here changes it for everyone who never chose for that group.

/** How she wants a group's email: at once, gathered into the daily or weekly summary, or not at all. */
export type EmailMode = "now" | "daily" | "weekly" | "off";
export const EMAIL_MODES: readonly EmailMode[] = ["now", "daily", "weekly", "off"];
export const isEmailMode = (v: unknown): v is EmailMode => typeof v === "string" && (EMAIL_MODES as readonly string[]).includes(v);

export const MEMBER_GROUPS = ["security", "decisions", "payments", "messages", "replies", "events", "community"] as const;
export const ADMIN_GROUPS = ["admin_decisions", "admin_messages", "admin_money", "admin_system", "admin_summary"] as const;
export type MemberGroup = (typeof MEMBER_GROUPS)[number];
export type AdminGroup = (typeof ADMIN_GROUPS)[number];
export type Group = MemberGroup | AdminGroup;
export const isGroup = (v: unknown): v is Group => typeof v === "string" && ([...MEMBER_GROUPS, ...ADMIN_GROUPS] as readonly string[]).includes(v);
export const isAdminGroup = (g: Group): g is AdminGroup => (ADMIN_GROUPS as readonly string[]).includes(g);

type GroupDefaults = {
  label: string;
  /** What it covers, in her words. */
  about: string;
  /** Required: always on, never stored, never unsubscribed; `reason` says why on the page. */
  required?: { reason: string };
  /** The email default for a member, or for an admin while no club inbox (ADMIN_ALERT_TO) is set. */
  email: EmailMode;
  /** An admin group's email default while the club inbox is set: the inbox gets it, so her own copy starts off. */
  emailWithClubInbox?: EmailMode;
  /** The modes the page offers for the group, in order (a summary only once the summaries exist). */
  modes: readonly EmailMode[];
  /** Shown on the page only once the site sends something in it. */
  live: boolean;
  /** Whether its notifications show on the bell by default (a required group's always do). */
  inApp: boolean;
  /** Browser push for a member or an admin with a device turned on: its default (on or off), or null when the group never pushes. */
  push: boolean | null;
};

/**
 * THE default table (the owner's decision, 2026-12-09: the plan's table, corrected where it misdescribed what the site
 * already does, which keeps its behaviour). One row per group.
 */
export const DEFAULTS: Record<Group, GroupDefaults> = {
  security: { label: "Account and security", about: "Confirming your email and resetting your password.", required: { reason: "We need these to keep your account yours." }, email: "now", modes: ["now"], live: true, inApp: false , push: null },
  decisions: { label: "Your application", about: "We got your application, the welcome, and our decision.", required: { reason: "These tell you where your membership stands." }, email: "now", modes: ["now"], live: true, inApp: true , push: null },
  payments: { label: "Payments and tickets", about: "Payments that need you, renewals, cancellations, ticket confirmations and refunds.", required: { reason: "Receipts and notices about your money are always sent." }, email: "now", modes: ["now"], live: true, inApp: true , push: null },
  messages: { label: "Someone wrote to you", about: "Coffee requests, introductions and messages through your profile.", email: "now", modes: ["now", "off"], live: true, inApp: true , push: true },
  replies: { label: "Replies", about: "Replies to your posts and your Looking for.", email: "daily", modes: ["daily", "off"], live: false, inApp: true , push: false },
  events: { label: "Events", about: "Changes to and cancellations of events you said you’d come to. A cancelled event you paid for is always emailed.", email: "now", modes: ["now", "off"], live: true, inApp: true , push: false },
  community: { label: "Community", about: "This week’s Lexicon question and the Monday email.", email: "weekly", modes: ["weekly", "off"], live: true, inApp: true , push: null },
  admin_decisions: { label: "Needs a decision", about: "New applications, member reviews, Spotlight answers and a spot opening on a full event.", email: "now", emailWithClubInbox: "off", modes: ["now", "off"], live: true, inApp: true , push: false },
  admin_messages: { label: "Messages", about: "Contact messages and partnership inquiries.", email: "now", emailWithClubInbox: "off", modes: ["now", "off"], live: true, inApp: true , push: false },
  admin_money: { label: "Money problems", about: "Payments that couldn’t start, failed refunds, disputes and ticket mismatches.", required: { reason: "The club inbox always gets these; without one, every admin does." }, email: "now", emailWithClubInbox: "off", modes: ["now", "off"], live: true, inApp: true , push: false },
  admin_system: { label: "System", about: "Gmail disconnected.", required: { reason: "The club inbox always gets these; without one, every admin does." }, email: "now", emailWithClubInbox: "off", modes: ["now", "off"], live: true, inApp: true , push: null },
  admin_summary: { label: "Morning summary", about: "What still waits on a decision.", email: "daily", emailWithClubInbox: "off", modes: ["daily", "off"], live: false, inApp: false , push: null },
};

/**
 * Every kind of notification the site sends: its group, and `guests` when someone without a membership (a guest,
 * a pending or declined account) still gets it because she asked for it (an RSVP's mails). An optional kind without
 * `guests` goes only to approved members and admins. `direct`: sent at once, not through the outbox (Better Auth's).
 */
export const KINDS = {
  "account.confirm_email": { group: "security", direct: true },
  "account.reset_password": { group: "security", direct: true },
  "application.received": { group: "decisions" },
  "decision.welcome": { group: "decisions", bell: "You’re in. Welcome to the Collective.", link: "/account" },
  "decision.decline": { group: "decisions", bell: "There’s news about your application.", link: "/account" },
  "payment.reconfirm": { group: "payments", bell: "Please confirm your membership price.", link: "/account/billing" },
  "payment.failed": { group: "payments", bell: "Your membership payment needs you.", link: "/account/billing" },
  "payment.renewal": { group: "payments", bell: "Your membership renews soon.", link: "/account/billing" },
  "payment.cancel_confirmed": { group: "payments", bell: "Your membership will end.", link: "/account/billing" },
  "ticket.confirmed": { group: "payments", bell: "Your ticket is confirmed.", link: "/account#events" },
  "ticket.refunded": { group: "payments", bell: "Your ticket was refunded.", link: "/account#events" },
  "headshot.requested": { group: "payments", bell: "Your headshot request is in.", link: "/account#headshot" },
  "headshot.refunded": { group: "payments", bell: "Your headshot payment was refunded.", link: "/account#headshot" },
  "event.cancelled_paid": { group: "payments", bell: "An event you paid for was cancelled.", link: "/account#events" },
  "event.rsvp_confirmation": { group: "events", guests: true, required: true },
  "event.changed": { group: "events", guests: true, bell: "An event you said you’d come to has new details.", link: "/account#events" },
  "event.cancelled": { group: "events", guests: true, bell: "An event you said you’d come to was cancelled.", link: "/account#events" },
  "message.coffee": { group: "messages", bell: "A member would like to meet you for a coffee. The email has her note.", link: "/account" },
  "message.introduction": { group: "messages", bell: "A member introduced you to someone. The email has the details.", link: "/directory" },
  "message.lead": { group: "messages", bell: "You have a new message through your profile.", link: "/account#leads" },
  "community.weekly_question": { group: "community", bell: "This week’s Lexicon question is up.", link: "/account#weekly" },
  "guest.invitation": { group: "events", guests: true, required: true },
  "confirmation.contact": { group: "messages", guests: true, required: true },
  "confirmation.partnership": { group: "messages", guests: true, required: true },
  "confirmation.form": { group: "messages", guests: true, required: true },
  "admin.application": { group: "admin_decisions", bell: "A new application is waiting.", link: "/admin/applications" },
  "admin.review": { group: "admin_decisions", bell: "A member review is waiting.", link: "/admin/reviews" },
  "admin.spotlight": { group: "admin_decisions", bell: "A Spotlight answer came in.", link: "/admin/spotlight" },
  "admin.spot_open": { group: "admin_decisions", bell: "A spot opened on a full event with a waitlist.", link: "/admin/events" },
  "admin.contact": { group: "admin_messages", bell: "A new contact message.", link: "/admin/inbox" },
  "admin.partnership": { group: "admin_messages", bell: "A new partnership inquiry.", link: "/admin/inbox" },
  "admin.money": { group: "admin_money", bell: "A payment needs an admin. The club inbox has the details.", link: "/admin/activity" },
  "admin.system": { group: "admin_system", bell: "Something on the site needs an admin.", link: "/admin/activity" },
} as const satisfies Record<string, { group: Group; guests?: true; direct?: true; required?: true; bell?: string; link?: `/${string}` }>;
export type Kind = keyof typeof KINDS;
export type AdminKind = { [K in Kind]: (typeof KINDS)[K]["group"] extends AdminGroup ? K : never }[Kind];

export const groupOf = (kind: Kind): Group => KINDS[kind].group;
/** Sent whatever she chose: its group is required, or the kind itself is (an RSVP's confirmation carries her link). */
export const isRequired = (kind: Kind): boolean => !!DEFAULTS[groupOf(kind)].required || ("required" in KINDS[kind] && KINDS[kind].required === true);
export const toGuests = (kind: Kind): boolean => "guests" in KINDS[kind] && KINDS[kind].guests === true;

/**
 * The bell's line and link for a kind, or null for one the bell never shows (a guest's mail, a security link). The
 * line is fixed per kind: the bell holds no copy of a message, a name or an event's title (ids and a link only).
 */
export const bellOf = (kind: Kind): { text: string; link: string } | null => {
  const k = KINDS[kind] as { bell?: string; link?: string };
  return k.bell && k.link ? { text: k.bell, link: k.link } : null;
};

/** Whether any kind in a group shows on the bell (its row on Account → Notifications offers the bell only then). */
export const groupRings = (group: Group): boolean => (Object.keys(KINDS) as Kind[]).some((k) => groupOf(k) === group && bellOf(k) !== null);

/** A group's email default for this reader: an admin group's depends on whether the club inbox is set. */
export const defaultEmail = (group: Group, clubInbox: boolean): EmailMode =>
  (clubInbox && DEFAULTS[group].emailWithClubInbox) || DEFAULTS[group].email;
