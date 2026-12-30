// What /admin's Activity says about each recorded action: one plain sentence per admin_actions or audit_log row
// (SYE-68; admin_actions' own sentences are describeAction's in format.ts). Pure, so the server builds the sentences it
// searches and pages, and tests read them directly.
import { BADGES, isAwardedBadge } from "@/features/badges/rules";
import { isMonth } from "@/features/cal/time";
import { inboxNoun } from "@/features/contact/inbox-kinds";
import { monthName } from "@/features/zoom/zoom";

/** One line of the Activity list: who did it (an admin's name, "The site" for the app's own jobs), what, and when. */
export type ActivityEntry = { key: string; at: string; actor: string; text: string };
/** Rows per "Show older activity", and how many pages the list goes back at most. */
export const ACTIVITY_PAGE = 50;
export const ACTIVITY_MAX_PAGES = 20;

/** A name resolved at read time; null when the account, application or record is gone. */
export type Names = (id: unknown) => string | null;

const TIERS: Record<string, string> = { guest: "Guest", member: "Member", business: "Business", nonprofit: "Nonprofit" };
const COHORTS: Record<string, string> = {
  nb50: "North Brooklyn Founding 50", wq12: "first 12 Western Queens", registered_2026: "registered-by-2026",
};
const MARKET: Record<string, string> = { sell: "for sale", swap: "to swap", give: "to give away", offer: "a member offer" };
export const REMOVED_ACCOUNT = "a removed account";
/** The same, where it starts the line: whoever acted may have been a member as well as an admin. */
export const REMOVED_ACTOR = "A removed account";
const tier = (t: unknown) => (typeof t === "string" ? TIERS[t] ?? t : "an unknown tier");
/** A membership plan's key (`business_yearly`) as its tier; the raw word for a plan no longer sold. */
const planTier = (p: unknown) => (typeof p === "string" ? tier(p.replace(/_(yearly|monthly)$/, "")) : tier(p));
const cohort = (c: unknown) => (typeof c === "string" ? COHORTS[c] ?? c : "no");
const num = (n: unknown) => (typeof n === "number" ? n : 0);
const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
const day = (iso: unknown) => (typeof iso === "string" && !Number.isNaN(Date.parse(iso)) ? iso.slice(0, 10) : "an unknown date");
const zoomMonth = (m: unknown) => (isMonth(m) ? monthName(m) : "an unknown month");
const REFUND: Record<string, string> = {
  event_cancelled: "the event was cancelled", event_full: "the event was full", seat_failed: "her RSVP couldn’t be written",
  duplicate: "she had already paid on another page", admin: "an admin refunded it", dashboard: "refunded in Stripe",
};
const HEADSHOT_REFUND: Record<string, string> = {
  seat_failed: "her account was gone when it was paid", duplicate: "her session was already paid for", admin: "an admin refunded it", dashboard: "refunded in Stripe",
};
const WHY: Record<string, string> = { cant_come: "she can’t come", host: "the club changed the event", error: "paid by mistake", other: "another reason" };
/** A form by the name it had when the row was written. */
const formName = (name: unknown) => (typeof name === "string" && name ? `the form “${name}”` : "a form");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** An automation by the name it had when the row was written. */
const automationName = (name: unknown) => (typeof name === "string" && name ? `the automation “${name}”` : "an automation");
/** A mail action's object: one message, or a whole conversation of so many. */
/** What went wrong around a send that went out: the Sent copy missing, addresses it never reached. */
const sendNotes = (d: Record<string, unknown>) =>
  `${d.copied === false ? " (no copy in Gmail’s Sent)" : ""}${num(d.missed) ? ` (${plural(num(d.missed), "address", "addresses")} not reached)` : ""}`;
const mailWhat = (d: Record<string, unknown>) => (typeof d.thread === "number" ? `a conversation (${plural(d.thread, "message")})` : "a message");

/** `op` is the outbox row's kind (email, newsletter, unsubscribe), read now for an outbox row; null once it is gone. */
export type AuditRow = { kind: string; subject_type: string | null; subject_id: string | null; detail: Record<string, unknown>; op?: string | null };
const DELIVERY: Record<string, string> = { email: "an email", newsletter: "a newsletter sign-up", unsubscribe: "a newsletter removal" };
const delivery = (op: string | null | undefined) => (op ? DELIVERY[op] ?? `a ${op}` : "a queued email or newsletter change");

/** The sentence for one audit_log row; a kind it doesn't know yet is still shown, by its name. */
export function describeAudit(row: AuditRow, names: Names): string {
  const said = auditSentence(row, names);
  // A change an admin confirmed on one of Eve's cards (TWCN-20): the page's own row, marked.
  return row.detail.via === "eve" && !row.kind.startsWith("eve.") ? `${said}, through Eve` : said;
}

function auditSentence(row: AuditRow, names: Names): string {
  const d = row.detail;
  const person = (id: unknown) => names(id) ?? REMOVED_ACCOUNT;
  const whose = (id: unknown) => `${person(id)}’s`;
  const subject = row.subject_type === "member" || row.subject_type === "user" ? row.subject_id : undefined;
  switch (row.kind) {
    case "member.tier": {
      const parts: string[] = [];
      if (d.from_tier !== d.tier) parts.push(`changed ${whose(subject)} tier from ${tier(d.from_tier)} to ${tier(d.tier)}`);
      if (d.from_founding !== d.founding) parts.push(d.founding ? `marked ${person(subject)} a founding member` : `took ${whose(subject)} founding mark off`);
      if (d.from_ambassador !== d.ambassador) parts.push(d.ambassador ? `made ${person(subject)} an ambassador` : `took ${whose(subject)} ambassador mark off`);
      if (d.tier_source === "admin") parts.push("took her tier over from payment");
      return parts.length ? parts.join("; ") : `saved ${whose(subject)} tier unchanged`;
    }
    case "member.tier-source":
      return d.to === "payment"
        ? `handed ${whose(subject)} tier back to her payment${d.tier === "guest" ? `, so with no live subscription she went from ${tier(d.from_tier)} to Guest` : ""}${d.sync ? " and queued a sync from Stripe" : ""}`
        : `took ${whose(subject)} tier over from her payment`;
    case "member.nonprofit-verified": return `verified ${whose(subject)} nonprofit status`;
    case "member.nonprofit-unverified": return `cleared ${whose(subject)} nonprofit verification`;
    case "member.cohort":
      return d.to ? `put ${person(subject)} in the ${cohort(d.to)} cohort${d.from ? ` (was ${cohort(d.from)})` : ""}` : `took ${person(subject)} out of the ${cohort(d.from)} cohort`;
    case "member.signed-out": return `signed ${person(subject)} out${d.for === "removal" ? " to remove her" : ""}`;
    case "member.star_of_the_month": return d.to
      ? `named ${person(d.to)} Star of the Month for ${String(d.month)}${d.from ? `, instead of ${person(d.from)}` : ""}`
      : `cleared the Star of the Month for ${String(d.month)} (was ${person(d.from)})`;
    case "member.badge": {
      const badge = isAwardedBadge(d.badge) ? `the ${BADGES[d.badge].label} badge` : "a badge";
      return d.awarded === true ? `gave ${person(subject)} ${badge}` : `took ${badge} from ${person(subject)}`;
    }
    case "member.link_emailed": return `emailed ${person(subject)} a personal ${d.purpose === "spotlight" ? "Spotlight" : "review"} link`;
    case "application.bulk_approved": return `approved ${d.approved ?? 0} waiting application${d.approved === 1 ? "" : "s"} at once, with no welcome email${typeof d.skipped === "number" && d.skipped > 0 ? ` (${d.skipped} skipped)` : ""}`;
    case "member.removed": return `removed ${names(subject) ?? "a member"} for good`;
    case "member.photo_set": return d.replaced === true ? `replaced ${whose(subject)} photo` : `added a photo for ${person(subject)}`;
    case "member.photo_removed": return `removed ${whose(subject)} photo`;
    case "import.photo_set": return `${d.replaced === true ? "replaced the photo waiting for" : "added a photo for"} ${names(row.subject_id) ?? "an imported member"}, who hadn’t signed up yet`;
    case "application.photo_set": return `${d.replaced === true ? "replaced the photo waiting for" : "added a photo for"} an approved applicant, who hadn’t signed up yet`;
    case "application.photo_removed": return "removed the photo waiting for an approved applicant";
    case "member.photo_confirmed": return "said the photo waiting for her account is her, so it is her portrait now";
    case "member.photo_refused": return "said the photo waiting for her account is not her, so it was deleted";
    case "import.photo_removed": return `removed the photo waiting for ${names(row.subject_id) ?? "an imported member"}`;
    case "application.removed": return `removed ${d.status === "approved" || d.status === "declined" ? `${d.status === "approved" ? "an" : "a"} ${d.status}` : "a pending"} application for good`;
    case "import.removed": return "removed an imported member’s record for good";
    case "inbox.message-removed": return `removed ${inboxNoun(d.kind)} for good`;
    case "inbox.replied": return `answered ${inboxNoun(d.kind)} by email`;
    case "mail.opened": return typeof d.thread === "number" ? `opened a conversation in the club’s mail (${plural(num(d.thread), "message")})` : "opened a message in the club’s mail";
    case "mail.replied": return `${d.all === true ? "replied to everyone on" : "replied to"} a message in the club’s mail${sendNotes(d)}`;
    case "mail.archived": return `archived ${mailWhat(d)} in the club’s mail`;
    case "mail.unarchived": return `moved ${mailWhat(d)} back to the club’s inbox`;
    case "mail.marked_read": return `marked ${mailWhat(d)} in the club’s mail read`;
    case "mail.marked_unread": return `marked ${mailWhat(d)} in the club’s mail unread`;
    case "mail.starred": return `starred ${mailWhat(d)} in the club’s mail`;
    case "mail.unstarred": return `took the star off ${mailWhat(d)} in the club’s mail`;
    case "mail.trashed": return `moved ${mailWhat(d)} in the club’s mail to Trash`;
    case "mail.untrashed": return `moved ${mailWhat(d)} in the club’s mail out of Trash`;
    case "mail.marked_spam": return `reported ${mailWhat(d)} in the club’s mail as spam`;
    case "mail.unmarked_spam": return `moved ${mailWhat(d)} in the club’s mail out of Spam`;
    case "mail.composed": return `sent a new message from the club’s address to ${plural(num(d.recipients), "address", "addresses")}${sendNotes(d)}`;
    case "mail.forwarded": return `forwarded a message in the club’s mail to ${plural(num(d.recipients), "address", "addresses")}${num(d.attachments) ? `, with ${plural(num(d.attachments), "attachment")}` : ""}${sendNotes(d)}`;
    case "mail.attachment_downloaded": return "downloaded an attachment from the club’s mail";
    case "gmail.connected": return "connected the club’s Gmail to admin Mail";
    case "gmail.disconnected": return "disconnected the club’s Gmail from admin Mail";
    case "market.item-removed": return `took down ${whose(d.member)} market listing${typeof d.kind === "string" && MARKET[d.kind] ? ` (${MARKET[d.kind]})` : ""}`;
    case "article.removed": return `removed an article by ${person(d.author)}`;
    case "feed.post_removed": return `deleted a newsfeed post by ${person(d.author)}`;
    case "feed.reports_cleared": return "kept a newsfeed post that members had reported";
    case "feed.reply_removed": return `deleted a newsfeed reply by ${person(d.author)}`;
    case "room.message_removed": return `removed a chat message by ${person(d.author)}`;
    case "article.limit-lifted": return `lifted ${whose(subject)} article limit for ${String(d.month)}`;
    case "event.created": return "created an event";
    case "event.updated": return `edited an event${typeof d.fields === "string" && d.fields ? ` (fields: ${d.fields.split(",").join(", ")})` : ""}`;
    case "event.published": return "made an event public";
    case "event.link_only": return "made an event visible only by link";
    case "event.members_only": return "made an event members-only";
    case "event.drafted": return "moved an event back to draft";
    case "event.access_changed": return "changed who an event is for";
    case "event.cancelled": return `cancelled an event (emailed ${num(d.emailed)})`;
    case "event.rsvp_set": return "set an RSVP on an event";
    case "form.created": return `created ${formName(d.name)}${d.open === false ? ", closed" : ""}`;
    case "form.opened": return `opened ${formName(d.name)}`;
    case "form.closed": return `closed ${formName(d.name)}`;
    case "form.deleted": return `deleted ${formName(d.name)} and its ${num(d.answers)} ${d.answers === 1 ? "answer" : "answers"}`;
    case "membership_form.opened": return `opened ${row.subject_id === "review" ? "the member review" : "the application (/join)"}`;
    case "membership_form.closed": return `closed ${row.subject_id === "review" ? "the member review" : "the application (/join)"}`;
    case "automation.created": return `created ${automationName(d.name)}, a draft`;
    case "automation.saved": return `saved ${automationName(d.name)} (version ${num(d.version)}${num(d.problems) ? `, ${plural(num(d.problems), "thing")} left to do` : ""})`;
    case "automation.switched_on": return `switched ${automationName(d.name)} on`;
    case "automation.switched_off": return `switched ${automationName(d.name)} off`;
    case "automation.duplicated": return `made ${automationName(d.name)} as a copy, a draft`;
    case "automation.deleted": return `deleted ${automationName(d.name)} with ${plural(num(d.runs), "run")}${num(d.retired) ? ` (${plural(num(d.retired), "unsent email")} taken back)` : ""}`;
    case "automation.run_stopped": return subject ? `stopped ${whose(subject)} run of ${automationName(d.name)}` : `stopped a run of ${automationName(d.name)}`;
    case "automation.members_added": return `added ${plural(num(d.started), "member")} to ${automationName(d.name)}${num(d.asked) > num(d.started) ? ` (${num(d.asked) - num(d.started)} passed by: not approved, or already added)` : ""}`;
    case "automation.test_sent": return "sent herself a test of an automation email";
    case "review.handled": return `marked ${whose(d.member)} review handled`;
    case "guestbook.remove": return `removed a guestbook note from ${person(d.writer)} to ${person(d.owner)}`;
    case "guest.invited": return "invited a guest to an event";
    case "guest.withdrawn": return "withdrew a guest invitation to an event";
    case "guest.accepted": return `recorded a guest of ${person(d.member)} accepting her invitation to an event`;
    case "guest-waiver.saved": return d.on ? "saved the guest waiver" : "cleared the guest waiver";
    case "weekly.question.set": return `${d.changed ? "changed" : "set"} the weekly question for the week of ${row.subject_id}`;
    case "weekly.question.removed": return `removed the weekly question for the week of ${row.subject_id} (${plural(num(d.answers), "answer")})`;
    case "notify.community_week": return `told members of the new members and events in their constellation for the week of ${String(d.week)} (${plural(num(d.told), "notice")})`;
    case "weekly.email.queued": return `queued the Monday question email for the week of ${String(d.week)} (${plural(num(d.mails), "email")})`;
    case "weekly.answer.removed": return `removed ${whose(subject)} weekly answer for the week of ${String(d.week)}`;
    case "highlight.picked": return `picked ${person(subject)} for Monday Highlights on ${day(d.week)}${d.replaced ? `, in place of ${person(d.replaced)}` : ""}`;
    case "highlight.cleared": return `took back ${whose(subject)} Monday Highlights pick for ${day(d.week)}`;
    case "zoom.confirmed": return `confirmed ${person(subject)} to host a Zoom in ${zoomMonth(d.month)}`;
    case "zoom.rescheduled": return d.date ? `set the day of ${whose(subject)} ${zoomMonth(d.month)} Zoom to ${day(d.date)}` : `cleared the day of ${whose(subject)} ${zoomMonth(d.month)} Zoom`;
    case "zoom.declined": return `declined ${whose(subject)} request to host a Zoom in ${zoomMonth(d.month)}`;
    case "zoom.taken_back": return `took back ${whose(subject)} Zoom in ${zoomMonth(d.month)}`;
    case "zoom.host_withdrew": return `withdrew from hosting a Zoom in ${zoomMonth(d.month)}`;
    case "coffee.requested": return `asked ${person(d.member)} for a coffee`;
    case "ai.draft": return `asked the writing helper for a draft of ${d.prompt === "business_story" ? "how her business started" : "what she does"}`;
    case "ai.you_both": return "had a You both sentence written for a member’s page";
    case "billing.tier": return `changed ${whose(subject)} tier from ${tier(d.from)} to ${tier(d.to)} after her payment`;
    case "billing.refund": return `refunded ${whose(subject)} yearly payment${typeof d.cents === "number" ? ` of ${money(d.cents)}` : ""} and ended her subscription${d.override ? ", as an exception: she had attended an included event" : ""}`;
    case "billing.cancel-now": return `cancelled ${whose(subject)} subscription now for breaking the Code of Conduct, with no refund`;
    case "billing.trial": return `gave ${person(subject)} a free month of Business, until ${day(d.until)}`;
    case "billing.trial-ended": {
      const ended = `ended ${whose(subject)} Business trial month${d.early ? " early" : ""}`;
      if (typeof d.kept === "string") return `${ended}; her tier stays ${tier(d.kept)}, as an admin set it meanwhile`;
      return `${ended}; ${d.back === "payment" ? "her tier follows her payment again" : `she is back to ${tier(d.back)}`}`;
    }
    case "billing.disputed": return `told the admins a payment${typeof d.cents === "number" ? ` of ${money(d.cents)}` : ""} was disputed (${String(d.reason).replace(/_/g, " ")})`;
    case "billing.refund_failed_later": return `told the admins a refund${typeof d.cents === "number" ? ` of ${money(d.cents)}` : ""} didn’t go through at Stripe after all`;
    case "billing.job_failed": return `gave up on a billing job (${String(d.kind)}, ${String(d.code)})`;
    case "billing.event_lost": return `couldn’t read again a Stripe event held while payments were off (${String(d.type)}, ${String(d.code)}); check it in Stripe’s dashboard`;
    case "billing.plan_chosen": return `chose the ${tier(d.plan)} plan`;
    case "billing.tier_source": return `let ${whose(subject)} payment set her tier`;
    case "billing.guest_until_paid": return `started ${person(subject)} as a Guest until she pays`;
    case "billing.card_missing": return `told the admins ${person(subject)} hasn’t saved a card yet`;
    case "billing.start_queued": return `queued the start of ${whose(subject)} subscription (${String(d.reason)})`;
    case "billing.reconfirm_asked": return `held the start of ${whose(subject)} subscription and asked her to confirm her new price`;
    case "billing.start_failed": return `couldn’t start ${whose(subject)} subscription (${String(d.code)})`;
    case "billing.cancel_requested": return `asked to end ${whose(subject)} membership at the end of what she has paid for`;
    case "billing.cancel_withdrawn": return `kept ${whose(subject)} membership after asking to end it`;
    case "billing.upgrade_pending": return `tried to move ${whose(subject)} membership from ${planTier(d.from)} to ${planTier(d.to)}, waiting on her payment`;
    case "billing.upgraded": return `moved ${whose(subject)} membership from ${planTier(d.from)} to ${planTier(d.to)}`;
    case "billing.first_payment_expired": return "saw a first membership payment expire at Stripe";
    case "billing.coupon_dropped": return "took the first-year coupon off a subscription that moved off Member yearly";
    case "ticket.paid": return `saw a ${money(num(d.cents))} event ticket paid at Stripe`;
    case "ticket.duplicate": return `saw a ${money(num(d.cents))} event ticket paid late, beside another she holds, and queued its refund`;
    case "ticket.unmatched": return `saw a paid ticket Checkout that matches no ticket${typeof d.cents === "number" ? ` (${money(d.cents)})` : ""}, and told the admins`;
    case "ticket.seated": return "put a paid ticket’s RSVP on the event";
    case "ticket.seat_failed": return `couldn’t put a paid ticket’s RSVP on the event (${String(d.code)}), and queued its refund`;
    case "ticket.refunded": return `refunded a ${money(num(d.cents))} event ticket (${REFUND[String(d.reason)] ?? String(d.reason)})`;
    case "ticket.refund_queued": return `queued a full refund of a ${money(num(d.cents))} event ticket (${REFUND[String(d.reason)] ?? String(d.reason)}${WHY[String(d.why)] ? `: ${WHY[String(d.why)]}` : ""})`;
    case "ticket.partly_refunded": return `saw ${money(num(d.refunded))} of a ${money(num(d.cents))} event ticket refunded in Stripe; the ticket stands`;
    case "ticket.release_failed": return `couldn’t turn a refunded ticket’s RSVP to Can’t go (${String(d.code)}), and told the admins`;
    case "ticket.refund_failed": return `couldn’t refund a ${money(num(d.cents))} event ticket (${String(d.code)})`;
    case "headshot.decided": return d.status === "requested" ? `put ${whose(subject)} headshot request back to waiting` : `${d.status === "confirmed" ? "confirmed" : "declined"} ${whose(subject)} headshot request`;
    case "headshot.paid": return `saw ${whose(subject)} ${money(num(d.cents))} headshot session paid at Stripe, and put her request in`;
    case "headshot.included": return `put ${whose(subject)} headshot request in as her included session`;
    case "headshot.duplicate": return `saw a ${money(num(d.cents))} headshot session paid that ${subject ? `${whose(subject)} request` : "no account"} doesn’t need, and queued its refund`;
    case "headshot.unmatched": return `saw a paid headshot Checkout that matches no payment${typeof d.cents === "number" ? ` (${money(d.cents)})` : ""}, and told the admins`;
    case "headshot.refund_asked": return `refunded ${whose(subject)} ${money(num(d.cents))} headshot session and declined her request`;
    case "headshot.refund_queued": return `saw a ${money(num(d.cents))} headshot session refunded in Stripe, and is checking the refund went through`;
    case "headshot.partly_refunded": return `saw ${money(num(d.refunded))} of a ${money(num(d.cents))} headshot session refunded in Stripe; her request stands`;
    case "headshot.refunded": return `refunded a ${money(num(d.cents))} headshot session (${HEADSHOT_REFUND[String(d.reason)] ?? String(d.reason)})`;
    case "headshot.refund_failed": return `couldn’t refund a ${money(num(d.cents))} headshot session (${String(d.code)})`;
    case "donation.received": return `saw ${whose(subject)} ${money(num(d.cents))} donation paid at Stripe, and thanked her`;
    case "donation.unmatched": return `saw a paid donation Checkout that matches no payment${typeof d.cents === "number" ? ` (${money(d.cents)})` : ""}, and told the admins`;
    case "donation.refund_queued": return `saw a ${money(num(d.cents))} donation refunded in Stripe, and is checking the refund went through`;
    case "donation.partly_refunded": return `saw ${money(num(d.refunded))} of a ${money(num(d.cents))} donation refunded in Stripe`;
    case "donation.refunded": return `recorded a ${money(num(d.cents))} donation as refunded in Stripe`;
    case "donation.refund_failed": return `couldn’t refund a ${money(num(d.cents))} donation (${String(d.code)})`;
    case "outbox.failed": return `gave up sending ${delivery(row.op)} (${String(d.code)})`;
    case "outbox.capped": return `held back an email: its recipient reached the day’s limit of ${num(d.cap)}`;
    case "ticket.details_swept": return `cleared the buyer’s name and address from ${plural(num(d.tickets), "ticket")} of ${plural(num(d.events), "event")} that ended over 30 days ago`;
    case "notion.event_mirror_failed": return `gave up copying an event to the club’s Notion calendar after ${plural(num(d.attempts), "try", "tries")} (${String(d.code)})`;
    case "waitlist.purged": return `cleared ${plural(num(d.rows), "waitlist place")} from ${plural(num(d.events), "past event")}`;
    case "member.admins_approved": return `made ${plural(num(d.profiles), "admin")} members, with a number and a listing`;
    case "account.unverified_purged": return `removed ${plural(num(d.accounts), "account")} never confirmed in 30 days`;
    case "account.drafts_made": return `made ${plural(num(d.accounts), "draft account")} for approved applicants, each waiting for its owner to accept it`;
    case "account.drafts_removed": return `took back ${plural(num(d.accounts), "draft account")} nobody had accepted`;
    case "eve.confirmed": {
      const on = typeof d.about === "string" ? ` for ${d.about}${typeof d.fields === "string" && d.fields ? ` (${d.fields})` : ""}` : "";
      return `confirmed “${typeof d.label === "string" ? d.label : String(d.operation)}”${on} through Eve${d.ok === false ? ", which didn’t fully go through" : ""}`;
    }
    case "eve.failed": return `confirmed “${typeof d.label === "string" ? d.label : String(d.operation)}” through Eve, which failed`;
    // No code logs this one any more (the emailed second step and its reset script went, 2026-12-21); the rows it left stay in the append-only log.
    case "account.second_factor_reset": return `reset ${whose(subject)} two-step sign-in and ended ${plural(num(d.sessions_ended), "session")}`;
    // Written by hand when the Notion list and Beehiiv were merged in (December 2026): no code logs these.
    case "member.synced": return `filled in ${whose(subject)} profile from Notion${typeof d.fields === "string" && d.fields ? ` (${d.fields.replace(/_/g, " ").split(",").join(", ")})` : ""}`;
    case "import.synced": return `filled in ${plural(num(d.records), "imported member’s record", "imported members’ records")} from Notion`;
    case "newsletter.synced": return `took ${plural(num(d.unsubscribed), "address", "addresses")} that unsubscribed in Beehiiv off the newsletter`;
    default: return `recorded “${row.kind}”${row.subject_type ? ` on a ${row.subject_type.replace(/_/g, " ")}` : ""}`;
  }
}
