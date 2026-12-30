// Every email that is new with TWCN-19's PR 3, in one file for the owner's yes (docs/agents/notifications.md). Nothing
// here is sent while NOTIFY_NEW is off (notify.ts). Each takes the site's address and the few facts it names; none
// carries a message's words, a note's text or an address. The bell's one-line versions are `bell` in KINDS.
// `new-notifications.test.ts` renders each with sample facts and checks none leaks a placeholder or an address.

export type Mail = { subject: string; text: string };

const SIGN = "The Women's Collective";
const hi = (first: string) => `Hi ${first},`;
const body = (...lines: string[]) => [...lines, "", SIGN, ""].join("\n");

/** feed.reply: a member replied to her post or her Looking for. */
export const replyMail = (base: string, first: string, replier: string, lookingFor: boolean, path = "/feed"): Mail => ({
  subject: lookingFor ? `${replier} replied to your Looking for` : `${replier} replied to your post`,
  text: body(hi(first), "", `${replier} replied to your ${lookingFor ? "Looking for" : "post"} on the feed.`, "", `Read it on the feed: ${base}${path}`),
});

/** feed.mention: a member named her with @ in a post or a reply. */
export const mentionMail = (base: string, first: string, writer: string, path: string): Mail => ({
  subject: `${writer} mentioned you on the feed`,
  text: body(hi(first), "", `${writer} mentioned you in a post on the feed.`, "", `Read it on the feed: ${base}${path}`),
});

/** admin.feed_report: a member asked the admins to look at a post. */
export const adminReportMail = (base: string, path: string): Mail => ({
  subject: "A member reported a post on the feed",
  text: body("A member asked you to look at a post on the feed.", "", "It stays up until you decide. The post says why it was reported, and never by whom.", "", `Open the post: ${base}${path}`),
});

/** guestbook.waiting: a note waits for her yes before it shows on her page. */
export const guestbookWaitingMail = (base: string, first: string, writer: string): Mail => ({
  subject: "A note for your Guestbook",
  text: body(hi(first), "", `${writer} left a note in your Guestbook. It shows on your page only once you approve it.`, "", `Read it and decide: ${base}/account#guestbook`),
});

/** guestbook.approved: the owner said yes to the note she left. */
export const guestbookApprovedMail = (base: string, first: string, owner: string): Mail => ({
  subject: `${owner} approved your Guestbook note`,
  text: body(hi(first), "", `${owner} approved the note you left in her Guestbook. It shows on her page now.`, "", `The directory: ${base}/directory`),
});

/** event.reminder: the day before an event she said she's going to. `elsewhere`: its RSVPs moved there since, so that is where her answer changes. */
export const reminderMail = (base: string, first: string, e: { title: string; when: string; where: string | null; slug: string; elsewhere?: { name: string; url: string } }): Mail => ({
  subject: `Tomorrow: ${e.title}`,
  text: body(
    hi(first), "", `A reminder that you're going to ${e.title} tomorrow.`, "", `When: ${e.when}`, ...(e.where ? [`Where: ${e.where}`] : []), "",
    `The event: ${base}/events/${e.slug}`, "", 
    e.elsewhere ? `RSVPs for it are on ${e.elsewhere.name} now. If you haven't answered there yet, or can't come after all, say so there: ${e.elsewhere.url}`
      : "If you can't come after all, change your answer on the event's page, so someone waiting can have your place.",
  ),
});

/** event.guest_accepted: the guest she invited said yes (and signed the guest waiver). */
export const guestAcceptedMail = (base: string, first: string, guest: string, title: string): Mail => ({
  subject: `${guest} is coming to ${title}`,
  text: body(hi(first), "", `${guest} accepted your invitation to ${title}. We've sent her the details.`, "", `Your events: ${base}/account#events`),
});

/** headshot.decided: an admin confirmed or declined her headshot request. `paid`: declined with her payment still standing. */
export const headshotDecidedMail = (base: string, first: string, confirmed: boolean, paid = false): Mail => ({
  subject: confirmed ? "Your headshot session is confirmed" : "About your headshot request",
  text: body(
    hi(first), "",
    confirmed ? "Your headshot request is confirmed. We'll be in touch about the day and the place." : paid ? "We can't take your headshot request for that day. Your payment is kept: choose another day at no charge, or write to us through the contact page." : "We can't take your headshot request this time. If you have a question about it, write to us through the contact page.",
    "", `Your request: ${base}/account#headshot`,
  ),
});

/** community.new_member: a listed member was welcomed in her constellation. Goes in the weekly summary by default. */
export const newMemberMail = (base: string, first: string, member: string, constellation: string): Mail => ({
  subject: `${member} joined ${constellation}`,
  text: body(hi(first), "", `${member} is a new member in your constellation, ${constellation}.`, "", `Say hello in the directory: ${base}/directory`),
});

/** community.new_event: an event in her constellation was published. Goes in the weekly summary by default. */
export const newEventMail = (base: string, first: string, e: { title: string; when: string; slug: string }, constellation: string): Mail => ({
  subject: `New in ${constellation}: ${e.title}`,
  text: body(hi(first), "", `${e.title} is on the calendar for ${constellation}: ${e.when}.`, "", `The event: ${base}/events/${e.slug}`),
});

/** message.received: a private message waits unread. Says who wrote, never what; `path` is the conversation (/messages?c=…). */
export const messageMail = (base: string, first: string, writer: string, path: string): Mail => ({
  subject: `${writer} sent you a message`,
  text: body(hi(first), "", `${writer} sent you a private message on The Women's Collective. We don't put what she wrote in an email.`, "", `Read it and reply: ${base}${path}`),
});

/** Her daily or weekly summary: each notification she chose to get this way, as its own email would have said it. */
export const summaryMail = (base: string, first: string, mode: "daily" | "weekly", items: { subject: string; text: string }[], footers: string[]): Mail => ({
  subject: mode === "daily" ? "Your day at The Women's Collective" : "Your week at The Women's Collective",
  text: [
    hi(first), "", mode === "daily" ? "Here is what came for you since yesterday's summary." : "Here is what came for you this week.", "",
    ...items.flatMap((i) => [`— ${i.subject}`, "", stripGreeting(i.text), ""]),
    ...footers, `Choose what we email you: ${base}/account/notifications`, "", SIGN, "",
  ].join("\n"),
});

/** An item's own email inside a summary: without its greeting and sign-off, which the summary has once. */
const stripGreeting = (text: string) => text.replace(/^Hi [^\n]*,\n\n/, "").replace(new RegExp(`\\n*${SIGN}\\n*$`), "").trim();

/** admin.headshot: a member asked for a headshot session. */
export const adminHeadshotMail = (base: string, member: string): Mail => ({
  subject: `Headshot request: ${member}`,
  text: body(`${member} asked for a headshot session.`, "", `Confirm or decline it in Bookings: ${base}/admin/bookings`),
});

/** admin.guest_accepted: a member's guest accepted and signed the guest waiver. */
export const adminGuestAcceptedMail = (base: string, member: string, title: string): Mail => ({
  subject: `A guest of ${member} is coming to ${title}`,
  text: body(`A guest invited by ${member} accepted the invitation to ${title} and signed the guest waiver.`, "", `Guests: ${base}/admin/guests`),
});

/** admin.guest_rsvp: a visitor answered Going or Maybe on an event's page. `guests`: how many she brings. */
export const adminGuestRsvpMail = (base: string, guest: string, title: string, status: "GOING" | "MAYBE", guests = 0): Mail => ({
  subject: `Guest RSVP: ${guest}, ${title}`,
  text: body(
    `${guest} RSVP’d to ${title} on the event's page, without signing in.`, "",
    `Answer: ${status === "GOING" ? "Going" : "Maybe"}`, ...(guests ? [`Bringing: ${guests} ${guests === 1 ? "guest" : "guests"}`] : []), "",
    `See who's coming: ${base}/admin/events`,
  ),
});

/** admin.card_missing: an approved member chose a paid plan and has saved no card. */
export const cardMissingMail = (base: string, member: string, plan: string, approved: string): Mail => ({
  subject: `No card saved yet: ${member}`,
  text: body(
    `${member} was approved on ${approved} for the ${plan} plan and hasn't saved a card yet.`, "",
    "Until she does, she stays on Guest and nothing is charged. She saves it on her Billing page:", `${base}/account/billing`, "",
    `Open All members: ${base}/admin/members`,
  ),
});

/** admin.form_answer: someone answered one of the club's forms. */
export const adminFormAnswerMail = (base: string, form: string, formId: string): Mail => ({
  subject: `New answer: ${form}`,
  text: body(`Someone answered "${form}".`, "", `Read the answers: ${base}/admin/forms/${formId}`),
});

export type Waiting = { applications: number; reviews: number; inbox: number; bookings: number; zoom: number; failedMail: number; failedJobs: number };

/** admin.summary: the morning summary, sent only when something waits. */
export const adminSummaryMail = (base: string, w: Waiting): Mail => {
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  const lines = [
    w.applications && `- ${n(w.applications, "application", "applications")} waiting: ${base}/admin/applications`,
    w.reviews && `- ${n(w.reviews, "member review", "member reviews")} waiting: ${base}/admin/reviews`,
    w.inbox && `- ${n(w.inbox, "new message", "new messages")} in the inbox: ${base}/admin/inbox`,
    w.bookings && `- ${n(w.bookings, "headshot request", "headshot requests")} waiting: ${base}/admin/bookings`,
    w.zoom && `- ${n(w.zoom, "request", "requests")} to host a Zoom waiting: ${base}/admin/zoom`,
    w.failedMail && `- ${n(w.failedMail, "email", "emails")} that couldn't be sent in the last day: ${base}/admin/activity`,
    w.failedJobs && `- ${n(w.failedJobs, "payment job", "payment jobs")} that gave up in the last day: ${base}/admin/activity`,
  ].filter((l): l is string => !!l);
  return { subject: "What waits at the Collective this morning", text: body("Good morning. Here is what still waits:", "", ...lines) };
};
