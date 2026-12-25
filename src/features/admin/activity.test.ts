// Activity's sentences (SYE-68): one plain sentence for every kind of audit_log row the code writes.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { describeAudit, REMOVED_ACCOUNT, type AuditRow } from "./activity";

const NAMES: Record<string, string> = { u1: "Rosa Diaz", u2: "Ana Ruiz" };
const names = (id: unknown) => (typeof id === "string" ? NAMES[id] ?? null : null);
const say = (kind: string, detail: Record<string, unknown> = {}, subject: [string, string] | null = ["member", "u1"]) =>
  describeAudit({ kind, subject_type: subject?.[0] ?? null, subject_id: subject?.[1] ?? null, detail } as AuditRow, names);

/** Every kind passed to logAudit in src/ (string literals, ternaries included), read from the code itself. */
function loggedKinds(): string[] {
  const files: string[] = [];
  const walk = (dir: string) => { for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(f) && !/\.test\./.test(f)) files.push(p); } };
  walk("src");
  const kinds = new Set<string>();
  for (const f of files) {
    for (const m of readFileSync(f, "utf8").matchAll(/logAudit\([\s\S]{0,200}?kind:\s*([^,}]+)[,}]/g)) {
      for (const lit of m[1]!.matchAll(/"([a-z0-9_.-]+)"/g)) kinds.add(lit[1]!);
    }
  }
  return [...kinds].sort();
}

describe("Activity's sentences", () => {
  it("has its own sentence for every kind the code logs, never the fallback", () => {
    const kinds = loggedKinds();
    expect(kinds).toEqual(expect.arrayContaining(["member.tier", "member.cohort", "member.tier-source", "guestbook.remove", "billing.tier"]));
    for (const kind of kinds) expect(say(kind), kind).not.toMatch(/^recorded “/);
    expect(say("something.new")).toBe("recorded “something.new” on a member");
  });

  it("counts what an automation still needs as things to do, not steps: a missing trigger is no step", () => {
    expect(say("automation.saved", { problems: 1 }, null)).toMatch(/1 thing left to do/);
    expect(say("automation.saved", { problems: 3 }, null)).toMatch(/3 things left to do/);
  });

  it("says what changed on a member's tier, founding and ambassador marks", () => {
    expect(say("member.tier", { from_tier: "member", tier: "business", from_founding: false, founding: true, from_ambassador: false, ambassador: false }))
      .toBe("changed Rosa Diaz’s tier from Member to Business; marked Rosa Diaz a founding member");
    expect(say("member.tier", { from_tier: "member", tier: "member", from_founding: true, founding: true, from_ambassador: true, ambassador: false }))
      .toBe("took Rosa Diaz’s ambassador mark off");
    expect(say("member.tier", { from_tier: "guest", tier: "member", from_founding: false, founding: false, from_ambassador: false, ambassador: false, tier_source: "admin" }))
      .toBe("changed Rosa Diaz’s tier from Guest to Member; took her tier over from payment");
  });

  it("names the plans of a move to Business, and a headshot decision, in plain words", () => {
    expect(say("billing.upgraded", { subscription: 1, from: "member_yearly", to: "business_yearly" })).toBe("moved Rosa Diaz’s membership from Member to Business");
    expect(say("billing.upgrade_pending", { subscription: 1, from: "member_monthly", to: "business_yearly" }))
      .toBe("tried to move Rosa Diaz’s membership from Member to Business, waiting on her payment");
    expect(say("headshot.decided", { status: "confirmed" })).toBe("confirmed Rosa Diaz’s headshot request");
    expect(say("headshot.decided", { status: "requested" })).toBe("put Rosa Diaz’s headshot request back to waiting");
  });

  it("names cohorts, nonprofit status and the tier source plainly", () => {
    expect(say("member.cohort", { from: null, to: "nb50" })).toBe("put Rosa Diaz in the North Brooklyn Founding 50 cohort");
    expect(say("member.cohort", { from: "wq12", to: null })).toBe("took Rosa Diaz out of the first 12 Western Queens cohort");
    expect(say("member.nonprofit-verified")).toBe("verified Rosa Diaz’s nonprofit status");
    expect(say("member.star_of_the_month", { month: "2026-12", from: null, to: "u1" })).toBe("named Rosa Diaz Star of the Month for 2026-12");
    expect(say("member.star_of_the_month", { month: "2026-12", from: "u1", to: "u2" })).toBe("named Ana Ruiz Star of the Month for 2026-12, instead of Rosa Diaz");
    expect(say("member.star_of_the_month", { month: "2026-12", from: "u2", to: null })).toBe("cleared the Star of the Month for 2026-12 (was Ana Ruiz)");
    expect(say("member.badge", { badge: "host", awarded: true })).toBe("gave Rosa Diaz the Host badge");
    expect(say("member.badge", { badge: "wellness_champion", awarded: false })).toBe("took the Wellness Champion badge from Rosa Diaz");
    expect(say("member.tier-source", { from: "admin", to: "payment", from_tier: "business", tier: "guest" }))
      .toBe("handed Rosa Diaz’s tier back to her payment, so with no live subscription she went from Business to Guest");
    expect(say("member.tier-source", { from: "payment", to: "admin" })).toBe("took Rosa Diaz’s tier over from her payment");
  });

  it("says what happened to an event ticket, in dollars and with the refund's reason", () => {
    expect(say("ticket.paid", { ticket: "t1", cents: 3000 }, ["event", "e1"])).toBe("saw a $30 event ticket paid at Stripe");
    expect(say("ticket.refunded", { ticket: "t1", cents: 1250, reason: "event_full" }, ["event", "e1"])).toBe("refunded a $12.50 event ticket (the event was full)");
    expect(say("ticket.refund_queued", { ticket: "t1", cents: 3000, reason: "admin", why: "cant_come" }, ["event", "e1"])).toBe("queued a full refund of a $30 event ticket (an admin refunded it: she can’t come)");
    expect(say("ticket.refund_queued", { ticket: "t1", cents: 3000, reason: "event_cancelled" }, ["event", "e1"])).toBe("queued a full refund of a $30 event ticket (the event was cancelled)");
    expect(say("headshot.partly_refunded", { cents: 7500, refunded: 500 }, ["member", "u2"])).toBe("saw $5 of a $75 headshot session refunded in Stripe; her request stands");
    expect(say("donation.partly_refunded", { cents: 5000, refunded: 1000 }, ["member", "u2"])).toBe("saw $10 of a $50 donation refunded in Stripe");
    expect(say("ticket.partly_refunded", { ticket: "t1", cents: 3000, refunded: 1000 }, ["event", "e1"])).toBe("saw $10 of a $30 event ticket refunded in Stripe; the ticket stands");
    expect(say("ticket.release_failed", { ticket: "t1", code: "UNAVAILABLE" }, ["event", "e1"])).toBe("couldn’t turn a refunded ticket’s RSVP to Can’t go (UNAVAILABLE), and told the admins");
    expect(say("ticket.details_swept", { tickets: 4, events: 1 })).toBe("cleared the buyer’s name and address from 4 tickets of 1 event that ended over 30 days ago");
    expect(say("ticket.refund_failed", { ticket: "t1", cents: 1205, code: "STRIPE" }, ["event", "e1"])).toBe("couldn’t refund a $12.05 event ticket (STRIPE)");
    expect(say("headshot.paid", { payment: "p1", cents: 2000 })).toBe("saw Rosa Diaz’s $20 headshot session paid at Stripe, and put her request in");
    expect(say("headshot.included", { booking: "b1" })).toBe("put Rosa Diaz’s headshot request in as her included session");
    expect(say("headshot.refund_asked", { payment: "p1", cents: 2000 })).toBe("refunded Rosa Diaz’s $20 headshot session and declined her request");
    expect(say("headshot.refunded", { payment: "p1", cents: 2000, reason: "dashboard" })).toBe("refunded a $20 headshot session (refunded in Stripe)");
    expect(say("headshot.refund_failed", { payment: "p1", cents: 2000, code: "card_declined" })).toBe("couldn’t refund a $20 headshot session (card_declined)");
  });

  it("calls a deleted account a removed account, and names the people in a guestbook note or review", () => {
    expect(say("member.cohort", { from: null, to: "wq12" }, ["member", "gone"])).toBe(`put ${REMOVED_ACCOUNT} in the first 12 Western Queens cohort`);
    expect(say("member.removed", {}, ["member", "gone"])).toBe("removed a member for good");
    expect(say("guestbook.remove", { owner: "u1", writer: "u2", status: "approved" }, ["guestbook_note", "7"])).toBe("removed a guestbook note from Ana Ruiz to Rosa Diaz");
    expect(say("feed.post_removed", { author: "u2" }, ["feed_post", "p1"])).toBe("deleted a newsfeed post by Ana Ruiz");
    expect(say("feed.reply_removed", { author: "gone", post: "p1" }, ["feed_reply", "r1"])).toBe(`deleted a newsfeed reply by ${REMOVED_ACCOUNT}`);
    expect(say("room.message_removed", { author: "u2" }, ["room_message", "7"])).toBe("removed a chat message by Ana Ruiz");
    expect(say("review.handled", { member: "gone" }, ["member_review", "r1"])).toBe("marked a removed account’s review handled");
  });

  it("describes the site's own jobs with their counts", () => {
    expect(say("account.unverified_purged", { accounts: 1 }, null)).toBe("removed 1 account never confirmed in 30 days");
    expect(say("waitlist.purged", { rows: 3, events: 2 }, null)).toBe("cleared 3 waitlist places from 2 past events");
    expect(say("notion.event_mirror_failed", { attempts: 5, code: "http-500" }, ["event", "e1"])).toBe("gave up copying an event to the club’s Notion calendar after 5 tries (http-500)");
    expect(say("notion.event_mirror_failed", { attempts: 1, code: "http-400" }, ["event", "e1"])).toBe("gave up copying an event to the club’s Notion calendar after 1 try (http-400)");
    const outbox = (kind: string, detail: Record<string, unknown>, op: string | null) =>
      describeAudit({ kind, subject_type: "outbox", subject_id: "9", detail, op }, names);
    expect(outbox("outbox.failed", { attempts: 5, code: "send-failed" }, "email")).toBe("gave up sending an email (send-failed)");
    expect(outbox("outbox.failed", { attempts: 5, code: "http-500" }, "unsubscribe")).toBe("gave up sending a newsletter removal (http-500)");
    expect(outbox("outbox.failed", { attempts: 5, code: "lease-expired" }, null)).toBe("gave up sending a queued email or newsletter change (lease-expired)");
    expect(outbox("outbox.capped", { cap: 3 }, "email")).toBe("held back an email: its recipient reached the day’s limit of 3");
    expect(say("billing.job_failed", { kind: "sync", code: "stripe-500" }, null)).toBe("gave up on a billing job (sync, stripe-500)");
    expect(say("billing.cancel_requested", { subscription: 1, at: 0 })).toBe("asked to end Rosa Diaz’s membership at the end of what she has paid for");
    expect(say("billing.cancel_withdrawn", { subscription: 1 })).toBe("kept Rosa Diaz’s membership after asking to end it");
    expect(say("billing.start_queued", { reason: "approved" })).toBe("queued the start of Rosa Diaz’s subscription (approved)");
    expect(say("billing.start_failed", { code: "invalid-request" })).toBe("couldn’t start Rosa Diaz’s subscription (invalid-request)");
    expect(say("billing.cancel-now", { subscription: 3, reason: "conduct" })).toBe("cancelled Rosa Diaz’s subscription now for breaking the Code of Conduct, with no refund");
    expect(say("billing.trial", { from_tier: "member", back: "payment", until: "2027-03-01T12:00:00.000Z" })).toBe("gave Rosa Diaz a free month of Business, until 2027-03-01");
    expect(say("billing.trial-ended", { early: true, back: "member" })).toBe("ended Rosa Diaz’s Business trial month early; she is back to Member");
    expect(say("billing.trial-ended", { early: false, back: "payment", kept: "nonprofit" })).toBe("ended Rosa Diaz’s Business trial month; her tier stays Nonprofit, as an admin set it meanwhile");
  });

  it("says each removal, the weekly question, billing and the old second-factor reset (rows it left) in its own words", () => {
    expect(say("application.removed", { status: "approved" }, ["application", "a1"])).toBe("removed an approved application for good");
    expect(say("application.removed", { status: "declined" }, ["application", "a1"])).toBe("removed a declined application for good");
    expect(say("application.removed", { status: "pending" }, ["application", "a1"])).toBe("removed a pending application for good");
    expect(say("import.removed", {}, ["legacy_member", "l1"])).toBe("removed an imported member’s record for good");
    expect(say("member.photo_set", { replaced: false })).toBe("added a photo for Rosa Diaz");
    expect(say("member.photo_set", { replaced: true })).toBe("replaced Rosa Diaz’s photo");
    expect(say("member.photo_removed")).toBe("removed Rosa Diaz’s photo");
    expect(say("import.photo_set", { replaced: false }, ["legacy_member", "l1"])).toBe("added a photo for an imported member, who hadn’t signed up yet");
    expect(say("import.photo_set", { replaced: true }, ["legacy_member", "u2"])).toBe("replaced the photo waiting for Ana Ruiz, who hadn’t signed up yet");
    expect(say("application.photo_set", { replaced: false }, ["application", "a1"])).toBe("added a photo for an approved applicant, who hadn’t signed up yet");
    expect(say("application.photo_set", { replaced: true }, ["application", "a1"])).toBe("replaced the photo waiting for an approved applicant, who hadn’t signed up yet");
    expect(say("application.photo_removed", {}, ["application", "a1"])).toBe("removed the photo waiting for an approved applicant");
    expect(say("member.photo_confirmed")).toBe("said the photo waiting for her account is her, so it is her portrait now");
    expect(say("member.photo_refused")).toBe("said the photo waiting for her account is not her, so it was deleted");
    expect(say("import.photo_removed", {}, ["legacy_member", "l1"])).toBe("removed the photo waiting for an imported member");
    expect(say("member.synced", { source: "notion", fields: "role_title,website" })).toBe("filled in Rosa Diaz’s profile from Notion (role title, website)");
    expect(say("import.synced", { source: "notion", records: 96 }, null)).toBe("filled in 96 imported members’ records from Notion");
    expect(say("newsletter.synced", { source: "beehiiv", unsubscribed: 2 }, null)).toBe("took 2 addresses that unsubscribed in Beehiiv off the newsletter");
    expect(say("inbox.message-removed", { kind: "partnership" }, ["inbox", "m1"])).toBe("removed a partnership inquiry for good");
    expect(say("inbox.message-removed", { kind: "event_proposal" }, ["inbox", "m1"])).toBe("removed an event idea for good");
    expect(say("inbox.replied", { kind: "event_host" }, ["inbox_message", "m1"])).toBe("answered an offer to host by email");
    expect(say("inbox.message-removed", { kind: "contact" }, ["inbox", "m1"])).toBe("removed a contact message for good");
    expect(say("highlight.picked", { week: "2026-12-14", replaced: null })).toBe("picked Rosa Diaz for Monday Highlights on 2026-12-14");
    expect(say("highlight.picked", { week: "2026-12-14", replaced: "u2" })).toBe("picked Rosa Diaz for Monday Highlights on 2026-12-14, in place of Ana Ruiz");
    expect(say("highlight.cleared", { week: "2026-12-14" })).toBe("took back Rosa Diaz’s Monday Highlights pick for 2026-12-14");
    expect(say("zoom.confirmed", { month: "2027-03", date: null })).toBe("confirmed Rosa Diaz to host a Zoom in March 2027");
    expect(say("zoom.rescheduled", { month: "2027-03", date: "2027-03-11" })).toBe("set the day of Rosa Diaz’s March 2027 Zoom to 2027-03-11");
    expect(say("zoom.rescheduled", { month: "2027-03", date: null })).toBe("cleared the day of Rosa Diaz’s March 2027 Zoom");
    expect(say("zoom.declined", { month: "2027-03" })).toBe("declined Rosa Diaz’s request to host a Zoom in March 2027");
    expect(say("zoom.taken_back", { month: "2027-03" })).toBe("took back Rosa Diaz’s Zoom in March 2027");
    expect(say("zoom.host_withdrew", { month: "2027-03" })).toBe("withdrew from hosting a Zoom in March 2027");
    expect(say("coffee.requested", { member: "u2" }, ["coffee_request", "7"])).toBe("asked Ana Ruiz for a coffee");
    expect(say("ai.draft", { prompt: "business_story" })).toBe("asked the writing helper for a draft of how her business started");
    expect(say("ai.draft", { prompt: "what_i_do" })).toBe("asked the writing helper for a draft of what she does");
    expect(say("ai.you_both")).toBe("had a You both sentence written for a member’s page");
    expect(say("guest.invited", { event: "e1" }, ["guest_invitation", "g1"])).toBe("invited a guest to an event");
    expect(say("guest.withdrawn", { event: "e1" }, ["guest_invitation", "g1"])).toBe("withdrew a guest invitation to an event");
    expect(say("guest.accepted", { event: "e1", member: "u1" }, ["guest_invitation", "g1"])).toBe("recorded a guest of Rosa Diaz accepting her invitation to an event");
    expect(say("guest-waiver.saved", { on: true }, null)).toBe("saved the guest waiver");
    expect(say("guest-waiver.saved", { on: false }, null)).toBe("cleared the guest waiver");
    expect(say("weekly.question.set", { changed: true }, ["weekly_question", "2026-12-07"])).toBe("changed the weekly question for the week of 2026-12-07");
    expect(say("weekly.question.set", {}, ["weekly_question", "2026-12-07"])).toBe("set the weekly question for the week of 2026-12-07");
    expect(say("weekly.question.removed", { answers: 1 }, ["weekly_question", "2026-12-07"])).toBe("removed the weekly question for the week of 2026-12-07 (1 answer)");
    expect(say("weekly.answer.removed", { week: "2026-12-07" })).toBe("removed Rosa Diaz’s weekly answer for the week of 2026-12-07");
    expect(say("weekly.email.queued", { week: "2026-12-07", mails: 2 })).toBe("queued the Monday question email for the week of 2026-12-07 (2 emails)");
    expect(say("billing.tier", { from: "guest", to: "member" })).toBe("changed Rosa Diaz’s tier from Guest to Member after her payment");
    expect(say("member.tier-source", { from: "admin", to: "payment", from_tier: "member", tier: "member", sync: true }))
      .toBe("handed Rosa Diaz’s tier back to her payment and queued a sync from Stripe");
    expect(say("account.second_factor_reset", { sessions_ended: 2 }, ["user", "u2"])).toBe("reset Ana Ruiz’s two-step sign-in and ended 2 sessions");
    expect(say("member.signed-out", { for: "removal" })).toBe("signed Rosa Diaz out to remove her");
    expect(say("market.item-removed", { member: "u1", kind: "swap" }, ["market_item", "4"])).toBe("took down Rosa Diaz’s market listing (to swap)");
    expect(say("article.removed", { author: "gone", status: "published" }, ["article", "a1"])).toBe(`removed an article by ${REMOVED_ACCOUNT}`);
    expect(say("article.limit-lifted", { month: "2026-12" })).toBe("lifted Rosa Diaz’s article limit for 2026-12");
    const ev = (kind: string, detail: Record<string, unknown> = {}) => say(kind, { calendar: "Main", ...detail }, ["event", "uid1"]);
    expect(ev("event.created", { fields: "title,start" })).toBe("created an event");
    expect(ev("event.updated", { fields: "title,location" })).toBe("edited an event (fields: title, location)");
    expect(ev("event.published")).toBe("made an event public");
    expect(ev("event.link_only")).toBe("made an event visible only by link");
    expect(ev("event.members_only")).toBe("made an event members-only");
    expect(ev("event.drafted")).toBe("moved an event back to draft");
    expect(ev("event.access_changed", { fields: "access" })).toBe("changed who an event is for");
    expect(ev("event.cancelled", { emailed: 4, note: true })).toBe("cancelled an event (emailed 4)");
    expect(ev("event.rsvp_set", { status: "yes" })).toBe("set an RSVP on an event");
    const form = (kind: string, detail: Record<string, unknown>) => say(kind, detail, ["form", "qg7qf83w"]);
    expect(form("form.created", { name: "ADM review form", open: true })).toBe("created the form “ADM review form”");
    expect(form("form.created", { name: "ADM review form", open: false })).toBe("created the form “ADM review form”, closed");
    expect(say("membership_form.closed", {}, ["membership_form", "application"])).toBe("closed the application (/join)");
    expect(say("membership_form.opened", {}, ["membership_form", "review"])).toBe("opened the member review");
    expect(form("form.opened", { name: "ADM review form" })).toBe("opened the form “ADM review form”");
    expect(form("form.closed", { name: "ADM review form", via: "eve", proposal: "p1" })).toBe("closed the form “ADM review form”, through Eve");
    expect(form("form.closed", {})).toBe("closed a form");
  });
});
