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
  /** Browser push for a member or an admin with a device turned on: its default (on or off), or null when the group never pushes. */
  push: boolean | null;
};

/**
 * THE default table (the owner's decision, 2026-12-09: the plan's table, corrected where it misdescribed what the site
 * already does, which keeps its behaviour). One row per group.
 */
export const DEFAULTS: Record<Group, GroupDefaults> = {
  security: { label: "Account and security", about: "Confirming your email and resetting your password.", required: { reason: "We need these to keep your account yours." }, email: "now", modes: ["now"], live: true, push: null },
  decisions: { label: "Your application", about: "We got your application, the welcome, and our decision.", required: { reason: "These tell you where your membership stands." }, email: "now", modes: ["now"], live: true, push: null },
  payments: { label: "Payments and tickets", about: "Payments that need you, renewals, cancellations, ticket confirmations and refunds.", required: { reason: "Receipts and notices about your money are always sent." }, email: "now", modes: ["now"], live: true, push: null },
  messages: { label: "Someone wrote to you", about: "Coffee requests, introductions and messages through your profile.", email: "now", modes: ["now", "off"], live: true, push: true },
  replies: { label: "Replies", about: "Replies to your posts and your Looking for.", email: "daily", modes: ["daily", "off"], live: false, push: false },
  events: { label: "Events", about: "Changes to and cancellations of events you said you’d come to. A cancelled event you paid for is always emailed.", email: "now", modes: ["now", "off"], live: true, push: false },
  community: { label: "Community", about: "This week’s Lexicon question and the Monday email.", email: "weekly", modes: ["weekly", "off"], live: true, push: null },
  admin_decisions: { label: "Needs a decision", about: "New applications, member reviews, Spotlight answers and a spot opening on a full event.", email: "now", emailWithClubInbox: "off", modes: ["now", "off"], live: true, push: false },
  admin_messages: { label: "Messages", about: "Contact messages and partnership inquiries.", email: "now", emailWithClubInbox: "off", modes: ["now", "off"], live: true, push: false },
  admin_money: { label: "Money problems", about: "Payments that couldn’t start, failed refunds, disputes and ticket mismatches.", required: { reason: "The club inbox always gets these; without one, every admin does." }, email: "now", emailWithClubInbox: "off", modes: ["now", "off"], live: true, push: false },
  admin_system: { label: "System", about: "Gmail disconnected.", required: { reason: "The club inbox always gets these; without one, every admin does." }, email: "now", emailWithClubInbox: "off", modes: ["now", "off"], live: true, push: null },
  admin_summary: { label: "Morning summary", about: "What still waits on a decision.", email: "daily", emailWithClubInbox: "off", modes: ["daily", "off"], live: false, push: null },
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
  "decision.welcome": { group: "decisions" },
  "decision.decline": { group: "decisions" },
  "payment.reconfirm": { group: "payments" },
  "payment.failed": { group: "payments" },
  "payment.renewal": { group: "payments" },
  "payment.cancel_confirmed": { group: "payments" },
  "ticket.confirmed": { group: "payments" },
  "ticket.refunded": { group: "payments" },
  "headshot.requested": { group: "payments" },
  "headshot.refunded": { group: "payments" },
  "event.cancelled_paid": { group: "payments" },
  "event.rsvp_confirmation": { group: "events", guests: true, required: true },
  "event.changed": { group: "events", guests: true },
  "event.cancelled": { group: "events", guests: true },
  "message.coffee": { group: "messages" },
  "message.introduction": { group: "messages" },
  "message.lead": { group: "messages" },
  "community.weekly_question": { group: "community" },
  "guest.invitation": { group: "events", guests: true, required: true },
  "confirmation.contact": { group: "messages", guests: true, required: true },
  "confirmation.partnership": { group: "messages", guests: true, required: true },
  "confirmation.form": { group: "messages", guests: true, required: true },
  "admin.application": { group: "admin_decisions" },
  "admin.review": { group: "admin_decisions" },
  "admin.spotlight": { group: "admin_decisions" },
  "admin.spot_open": { group: "admin_decisions" },
  "admin.contact": { group: "admin_messages" },
  "admin.partnership": { group: "admin_messages" },
  "admin.money": { group: "admin_money" },
  "admin.system": { group: "admin_system" },
} as const satisfies Record<string, { group: Group; guests?: true; direct?: true; required?: true }>;
export type Kind = keyof typeof KINDS;
export type AdminKind = { [K in Kind]: (typeof KINDS)[K]["group"] extends AdminGroup ? K : never }[Kind];

export const groupOf = (kind: Kind): Group => KINDS[kind].group;
/** Sent whatever she chose: its group is required, or the kind itself is (an RSVP's confirmation carries her link). */
export const isRequired = (kind: Kind): boolean => !!DEFAULTS[groupOf(kind)].required || ("required" in KINDS[kind] && KINDS[kind].required === true);
export const toGuests = (kind: Kind): boolean => "guests" in KINDS[kind] && KINDS[kind].guests === true;

/** A group's email default for this reader: an admin group's depends on whether the club inbox is set. */
export const defaultEmail = (group: Group, clubInbox: boolean): EmailMode =>
  (clubInbox && DEFAULTS[group].emailWithClubInbox) || DEFAULTS[group].email;
