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
  /** Shown once the new notifications are on (NOTIFY_NEW, notify.ts), when it holds only new ones. */
  liveWithNew?: true;
  /** The modes and the description once the new notifications are on, where they differ. */
  newModes?: readonly EmailMode[];
  aboutWithNew?: string;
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
  security: { label: "Account and security", about: "Confirming your email and resetting your password.", required: { reason: "We need these to keep your account yours." }, email: "now", modes: ["now"], live: true, inApp: false, push: null },
  decisions: { label: "Your application", about: "We got your application, the welcome, and our decision.", required: { reason: "These tell you where your membership stands." }, email: "now", modes: ["now"], live: true, inApp: true, push: null },
  payments: { label: "Payments and tickets", about: "Payments that need you, renewals, cancellations, ticket confirmations, refunds and donation thank-yous.", required: { reason: "Receipts and notices about your money are always sent." }, email: "now", modes: ["now"], live: true, inApp: true, push: null },
  messages: { label: "Someone wrote to you", about: "Coffee requests, introductions and messages from other members.", email: "now", modes: ["now", "off"], newModes: ["now", "daily", "off"], live: true, inApp: true, push: true,
    aboutWithNew: "Coffee requests, introductions, messages from other members and Guestbook notes waiting for you." },
  replies: { label: "Replies", about: "Replies, loves, reposts and mentions on the feed, and your Guestbook note approved.", email: "daily", modes: ["now", "daily", "off"], live: false, liveWithNew: true, inApp: true, push: false },
  events: { label: "Events", about: "Changes to and cancellations of events you said you’d come to, and the club’s answer when you ask to host a Zoom. A cancelled event you paid for and that answer are always emailed.", email: "now", modes: ["now", "off"], live: true, inApp: true, push: false,
    aboutWithNew: "Changes to, cancellations of and a reminder the day before events you said you’d come to, your guest’s answer, your headshot request and the club’s answer when you ask to host a Zoom. A cancelled event you paid for and that Zoom answer are always emailed." },
  community: { label: "Community", about: "This week’s Lexicon question, the Monday email and the club’s welcome and follow-up emails.", email: "weekly", modes: ["weekly", "off"], live: true, inApp: true, push: null,
    aboutWithNew: "This week’s Lexicon question, the Monday email, the club’s welcome and follow-up emails, and new members and events in your constellation in one weekly summary." },
  admin_decisions: { label: "Needs a decision", about: "New applications, member reviews, Spotlight answers, requests to host a Zoom and a spot opening on a full event.", email: "now", emailWithClubInbox: "off", modes: ["now", "off"], live: true, inApp: true, push: false,
    aboutWithNew: "New applications, member reviews, Spotlight answers, a spot opening on a full event, requests to host a Zoom, headshot requests, guests who RSVP to an event and guests accepting an invitation." },
  admin_messages: { label: "Messages", about: "Contact messages, partnership inquiries, event ideas and offers to host.", email: "now", emailWithClubInbox: "off", modes: ["now", "off"], live: true, inApp: true, push: false,
    aboutWithNew: "Contact messages, partnership inquiries, event ideas, offers to host, answers to the club’s forms and posts members report." },
  admin_money: { label: "Money problems", about: "Payments that couldn’t start, failed refunds, disputes and ticket mismatches.", required: { reason: "The club inbox always gets these; without one, every admin does." }, email: "now", emailWithClubInbox: "off", modes: ["now", "off"], live: true, inApp: true, push: false,
    aboutWithNew: "Payments that couldn’t start, failed refunds, disputes, ticket mismatches, an approved member who hasn’t saved a card, and a payment job that gave up (on the bell)." },
  admin_system: { label: "System", about: "Gmail disconnected, or Eve not answering.", required: { reason: "The club inbox always gets these; without one, every admin does." }, email: "now", emailWithClubInbox: "off", modes: ["now", "off"], live: true, inApp: true, push: null,
    aboutWithNew: "Gmail disconnected, or Eve not answering. Emails that couldn’t be sent are in the morning summary." },
  admin_summary: { label: "Morning summary", about: "What still waits on a decision.", email: "daily", emailWithClubInbox: "off", modes: ["daily", "off"], live: false, liveWithNew: true, inApp: false, push: null },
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
  "payment.reconfirm": { group: "payments", bell: "Your membership price changed. The email has the link to confirm it.", link: "/account/billing" },
  "payment.failed": { group: "payments", bell: "Your membership payment needs you.", link: "/account/billing" },
  "payment.renewal": { group: "payments", bell: "Your membership renews soon.", link: "/account/billing" },
  "payment.cancel_confirmed": { group: "payments", bell: "Your membership will end.", link: "/account/billing" },
  "ticket.confirmed": { group: "payments", bell: "Your ticket is confirmed.", link: "/account#events" },
  "ticket.refunded": { group: "payments", bell: "Your ticket was refunded.", link: "/account#events" },
  "donation.thanks": { group: "payments", bell: "Thank you for your donation.", link: "/membership" },
  "headshot.requested": { group: "payments", bell: "Your headshot request is in.", link: "/account#headshot" },
  "headshot.refunded": { group: "payments", bell: "Your headshot payment was refunded.", link: "/account#headshot" },
  "event.cancelled_paid": { group: "payments", bell: "An event you paid for was cancelled.", link: "/account#events" },
  "event.rsvp_confirmation": { group: "events", guests: true, required: true },
  "event.changed": { group: "events", guests: true, bell: "An event you said you’d come to has new details.", link: "/account#events" },
  "event.cancelled": { group: "events", guests: true, bell: "An event you said you’d come to was cancelled.", link: "/account#events" },
  // Her own request answered, and a change to a Zoom she hosts: emailed whatever her Events choice, like an RSVP's confirmation.
  "zoom.decided": { group: "events", required: true, bell: "There’s news about the Zoom you asked to host.", link: "/zoom" },
  "message.coffee": { group: "messages", bell: "A member would like to meet you for a coffee. The email has her note.", link: "/account" },
  "message.introduction": { group: "messages", bell: "A member introduced you to someone. The email has the details.", link: "/directory" },
  "message.lead": { group: "messages", bell: "You have a new message through your profile.", link: "/account#leads" },
  // A private message (/messages; docs/agents/messages.md) still unread two minutes after it came, told once by the site's
  // worker (src/features/messages/sync.server.ts) with only who wrote and a link to the conversation, never her words. Not
  // `new`: the owner's setting MESSAGES_URL is its switch, and a member who never opens it is never told. The bell's link is
  // the conversation's own (`Notice.link`); this one is where it falls back to.
  "message.received": { group: "messages", bell: "A member sent you a message.", link: "/messages" },
  "community.weekly_question": { group: "community", summary: false, bell: "This week’s Lexicon question is up.", link: "/account#weekly" },
  // An email an admin wrote into one of her automations (/admin/automations): its words and its timing are hers, and her
  // switching the automation on is its approval, so it is not `new`. No bell (its line would be all it could say, and it
  // rings even when Community's email is off, so a "the club wrote to you" with no email would mislead) and never in a
  // summary: a wait in the automation is the timing she chose.
  "automation.email": { group: "community", summary: false },
  // Her review or Spotlight link, sent by an admin who read the whole email on Eve's card: not `new`. No bell, which
  // couldn't carry the link, and never in a summary, where it would wait past the moment the admin sent it.
  "member.personal_link": { group: "community", summary: false },
  "guest.invitation": { group: "events", guests: true, required: true },
  "confirmation.contact": { group: "messages", guests: true, required: true },
  "confirmation.partnership": { group: "messages", guests: true, required: true },
  "confirmation.event_proposal": { group: "messages", guests: true, required: true },
  "confirmation.event_host": { group: "messages", guests: true, required: true },
  "confirmation.form": { group: "messages", guests: true, required: true },
  "admin.application": { group: "admin_decisions", bell: "A new application is waiting.", link: "/admin/applications" },
  "admin.review": { group: "admin_decisions", bell: "A member review is waiting.", link: "/admin/reviews" },
  "admin.spotlight": { group: "admin_decisions", bell: "A Spotlight answer came in.", link: "/admin/spotlight" },
  "admin.spot_open": { group: "admin_decisions", bell: "A spot opened on a full event with a waitlist.", link: "/admin/events" },
  "admin.zoom_host": { group: "admin_decisions", bell: "A member asked to host a Zoom.", link: "/admin/zoom" },
  "admin.zoom_withdrawn": { group: "admin_decisions", bell: "A confirmed Zoom host withdrew.", link: "/admin/zoom" },
  "admin.contact": { group: "admin_messages", bell: "A new contact message.", link: "/admin/inbox" },
  "admin.partnership": { group: "admin_messages", bell: "A new partnership inquiry.", link: "/admin/inbox" },
  "admin.event_proposal": { group: "admin_messages", bell: "Someone proposed an event.", link: "/admin/inbox" },
  "admin.event_host": { group: "admin_messages", bell: "Someone offered to host an event.", link: "/admin/inbox" },
  "admin.money": { group: "admin_money", bell: "A payment needs an admin. The club inbox has the details.", link: "/admin/activity" },
  "admin.system": { group: "admin_system", bell: "Something on the site needs an admin.", link: "/admin/activity" },
  // Eve's model or service failed (eve-alert.server.ts): at most one in six hours, whatever the number of failures.
  "admin.eve_down": { group: "admin_system", bell: "Eve isn’t answering. Check her model key and its credit.", link: "/admin" },
  // New with TWCN-19's PR 3, sent only while NOTIFY_NEW is "on" (the owner approves their wording first: texts.ts).
  "feed.reply": { group: "replies", new: true, bell: "Someone replied to your post.", link: "/feed" },
  "feed.love": { group: "replies", new: true, email: false, bell: "Someone loved your post.", link: "/feed" },
  "feed.mention": { group: "replies", new: true, bell: "Someone mentioned you on the feed.", link: "/feed" },
  "feed.repost": { group: "replies", new: true, email: false, bell: "Someone reposted your post.", link: "/feed" },
  "feed.quote": { group: "replies", new: true, email: false, bell: "Someone quoted your post.", link: "/feed" },
  "feed.reply_love": { group: "replies", new: true, email: false, bell: "Someone loved your reply.", link: "/feed" },
  "guestbook.waiting": { group: "messages", new: true, bell: "A member left a note in your Guestbook. It waits for your yes.", link: "/account#guestbook" },
  "guestbook.approved": { group: "replies", new: true, bell: "Your Guestbook note was approved.", link: "/directory" },
  "event.reminder": { group: "events", new: true, bell: "An event you’re going to is tomorrow.", link: "/account#events" },
  "event.guest_accepted": { group: "events", new: true, bell: "Your guest accepted your invitation.", link: "/account#events" },
  "headshot.decided": { group: "events", new: true, bell: "There’s news about your headshot request.", link: "/account#headshot" },
  "community.new_member": { group: "community", new: true, bell: "A new member joined your constellation.", link: "/directory" },
  "community.new_event": { group: "community", new: true, bell: "There’s a new event in your constellation.", link: "/calendar" },
  "admin.headshot": { group: "admin_decisions", new: true, bell: "A headshot request came in.", link: "/admin/bookings" },
  "admin.guest_accepted": { group: "admin_decisions", new: true, bell: "A guest accepted a member’s invitation.", link: "/admin/guests" },
  // A visitor answered Going or Maybe on an event's page (tellGuestRsvp), and an approved member with no card saved (missing-card.server.ts).
  "admin.guest_rsvp": { group: "admin_decisions", new: true, bell: "A guest RSVP’d to an event.", link: "/admin/events" },
  "admin.card_missing": { group: "admin_money", new: true, bell: "An approved member hasn’t saved a card yet.", link: "/admin/members" },
  "admin.form_answer": { group: "admin_messages", new: true, bell: "A form has a new answer.", link: "/admin/forms" },
  "admin.feed_report": { group: "admin_messages", new: true, bell: "A member reported a post on the feed.", link: "/feed" },
  "admin.job_failed": { group: "admin_money", new: true, email: false, bell: "A payment job gave up. Admin activity has it.", link: "/admin/activity" },
  "admin.summary": { group: "admin_summary", new: true },
} as const satisfies Record<string, {
  group: Group; guests?: true; direct?: true; required?: true; bell?: string; link?: `/${string}`;
  /** New with PR 3: sent only while NOTIFY_NEW is on. */ new?: true;
  /** On the bell only, never emailed. */ email?: false;
  /** Its own scheduled mail (the Monday email): never gathered into a summary. */ summary?: false;
}>;
export type Kind = keyof typeof KINDS;
export type AdminKind = { [K in Kind]: (typeof KINDS)[K]["group"] extends AdminGroup ? K : never }[Kind];

export const groupOf = (kind: Kind): Group => KINDS[kind].group;
/** Sent whatever she chose: its group is required, or the kind itself is (an RSVP's confirmation carries her link). */
export const isRequired = (kind: Kind): boolean => !!DEFAULTS[groupOf(kind)].required || ("required" in KINDS[kind] && KINDS[kind].required === true);
export const toGuests = (kind: Kind): boolean => "guests" in KINDS[kind] && KINDS[kind].guests === true;
const flag = (kind: Kind, key: "new" | "email" | "summary") => (KINDS[kind] as { new?: true; email?: false; summary?: false })[key];
/** New with PR 3: sent only while the new notifications are on. */
export const isNew = (kind: Kind): boolean => flag(kind, "new") === true;
/** On the bell only: never emailed, at once or in a summary. */
export const bellOnly = (kind: Kind): boolean => flag(kind, "email") === false;
/** May go into a daily or weekly summary when her group's choice is one. */
export const summarizes = (kind: Kind): boolean => flag(kind, "summary") !== false;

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

/** Whether the page shows a group: it sends something today, or it will once the new notifications are on (`on`). */
export const isLive = (group: Group, on: boolean): boolean => DEFAULTS[group].live || (on && DEFAULTS[group].liveWithNew === true);
/** The email modes the page offers for a group, and what it says the group covers, as the new notifications stand. */
export const modesOf = (group: Group, on: boolean): readonly EmailMode[] => (on && DEFAULTS[group].newModes) || DEFAULTS[group].modes;
export const aboutOf = (group: Group, on: boolean): string => (on && DEFAULTS[group].aboutWithNew) || DEFAULTS[group].about;

/** A group's email default for this reader: an admin group's depends on whether the club inbox is set. */
export const defaultEmail = (group: Group, clubInbox: boolean): EmailMode =>
  (clubInbox && DEFAULTS[group].emailWithClubInbox) || DEFAULTS[group].email;
