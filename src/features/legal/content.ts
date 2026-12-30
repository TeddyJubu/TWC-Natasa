// The legal pages (/privacy, /terms, /code-of-conduct) as data, drawn by LegalPage. Nothing here is legal wording made
// up in code (docs/LEGAL-PAGES-REQUIRED.md):
// - what the site does is stated from the code, with the numbers imported from it where a module can be;
// - what only the owner or a lawyer can say is a `needs` block: the page shows it as a marked gap, never a guess;
// - every section carries `review`, who still has to approve it. Clear it (delete the line) only when they have.
// While any mark is left the page says it is a draft (`openItems`). `openItems` is also the pull request's list.

import { GUIDELINES } from "@/features/applications/schema";
import { EDIT_MINUTES } from "@/features/feed/kinds";
import { POLICY, REFUND_DAYS, RENEWAL_NOTICE_DAYS } from "@/features/billing/plans";
import type { LegalPath } from "./pages";

/** Who supplies or approves a passage. A lawyer's passages are the owner's to approve as well. */
export type Reviewer = "owner" | "lawyer";
/** A run of text: plain, a bold lead-in, an in-app link or an email address. */
export type Inline = string | { strong: string } | { to: LegalPath | "/account" | "/account/billing" | "/account/notifications" | "/contact" | "/google-data" | "/join" | "/membership"; text: string } | { mailto: string };
export type Rich = string | readonly Inline[];
export type Block = { p: Rich } | { h3: string } | { ul: readonly Rich[] } | { needs: Reviewer; what: string };
export interface LegalSection {
  id: string;
  /** Its label under "On this page". */
  toc: string;
  title: string;
  /** Who still has to approve the words below; absent once they have. */
  review?: Reviewer;
  blocks: readonly Block[];
}
export interface LegalDoc {
  title: string;
  lede: string;
  sections: readonly LegalSection[];
}

const b = (strong: string) => ({ strong });
const CONDUCT = { to: "/code-of-conduct", text: "code of conduct" } as const;
const PRIVACY = { to: "/privacy", text: "privacy policy" } as const;
const CONTACT_FORM = { to: "/contact", text: "contact form" } as const;
const ACCOUNT = { to: "/account", text: "account page" } as const;
const CLUB = { mailto: POLICY.cancelAddress };
const owner = (what: string): Block => ({ needs: "owner", what });
const lawyer = (what: string): Block => ({ needs: "lawyer", what });

const EFFECTIVE = owner("The date this page takes effect, and how members are told when it changes.");
const DIRECTORY_RULE: Block = { p: [b("The directory is not a mailing list."), " Members’ details are there so people can connect, never so anyone can broadcast. No bulk outreach, no cold pitching, no adding people to lists they didn’t join."] };

export const privacy: LegalDoc = {
  title: "What we hold, and why",
  lede: "What this site collects, who sees it, which outside services touch it, how long it is kept, and how to delete it.",
  sections: [
    { id: "who", toc: "Who we are", title: "Who we are", review: "owner", blocks: [
      { p: "The Women’s Collective (“the Collective”, “we”) runs this site, its member directory and its events." },
      owner("The legal name of the entity that runs the Collective, what kind of entity it is and the state it is formed in, and a postal address for legal notices."),
      owner("The email address for privacy questions and requests."),
    ] },
    { id: "collect", toc: "What we collect", title: "What we collect", review: "owner", blocks: [
      { h3: "When you apply" },
      { ul: [
        "Your name, email address and phone number, where you’re based (a neighborhood, never a street address), the plan you choose, and your answers on the form.",
        "Your agreement to the community guidelines, and the name and date you sign with.",
        "While you fill the form in, your browser keeps a draft of your answers on your own device. It is cleared when you send the form, or after 30 days.",
      ] },
      { h3: "When you create an account" },
      { ul: [
        "Your name, email address and password. The password is stored only as a one-way hash.",
        "If we approve your application before you have an account, we may prepare a draft one for you from what you sent. Nobody can sign in to it and no member sees it until you accept it, by choosing a password from our email or signing in with Google.",
        "If you sign in with Google, your name and email address from Google and, if you have one, the address of your Google profile picture.",
        "For each signed-in session: when it started and when it expires, and the IP address and browser it started from.",
      ] },
      { h3: "Your profile" },
      { ul: [
        "What you or an admin put on your card and profile: your name, business, neighborhood, words, links, answers, portrait, logo, cover and portfolio photos; and, set by the club, your membership status, plan, catalogue number, badges and member-since date.",
        "Images you upload are stored without their metadata, location included; a photo keeps only which way up it goes.",
        "The maps show the centre of your neighborhood or a spot in it, never an address.",
        "For a Business member’s page: how many approved members viewed it each day and how many messages it brought, never who viewed. Those counts are kept 400 days.",
      ] },
      { h3: "What you write and do as a member" },
      { ul: [
        "Newsfeed posts with their photos and polls, replies, likes and reposts; chat messages; articles; answers to the weekly question; guestbook notes; and what you list in your market.",
        "The members you follow or mute and the posts you save, which only you see; your vote in a poll, which the page shows only as part of a count; and a post you report, which the admins see with your reason but not your name.",
        "The private chat rooms you join; and, only while you switch it on, that you are online.",
        "Introductions you make, coffees you ask for, requests to host a Zoom or have your headshot taken, and messages sent through a Business member’s page. An introduction or a coffee request is an email to the members it concerns; asking for a coffee gives her your email address.",
      ] },
      { h3: "Events" },
      { ul: [
        "When you RSVP or book a time: your name, email address, answer, any guests and any note. When you join a waitlist: your name and email address.",
        "RSVPs and bookings are kept in Cal, the scheduling software we run on our own server.",
        "Your browser remembers your RSVP or waitlist place on your own device, so the page can show it to you again.",
      ] },
      { h3: "If a member invites you" },
      { p: "A member who brings a guest gives us her guest’s name and email address. We email the guest one personal link; if she accepts, we keep when she did and the words of the waiver she accepted." },
      { h3: "Payments" },
      { p: "Cards are entered on Stripe’s own page and never reach this site. We keep your plan, amounts and dates, what was paid or refunded, and Stripe’s reference numbers. A ticket also keeps the name and email address it was bought with." },
      { h3: "When you write to us" },
      { ul: [
        "What you put in the contact, partnership and event forms, and in our other forms.",
        ["Email to and from the club’s addresses, which the admins also read on this site: ", { to: "/google-data", text: "how we use Google data" }, " says what is copied here."],
      ] },
      { h3: "The newsletter and email" },
      { ul: [
        "If you ask for the newsletter, your email address, and your name when you gave it on the application.",
        "Which emails and notifications you turned on or off and, for each device you turn notifications on for, the address and keys its browser made for them.",
        "Each email the site sends you, with your address and its text.",
      ] },
      { h3: "Records from before this site" },
      { p: "Members and newsletter subscribers from the club’s earlier systems were carried over, so we can recognise you when you create an account with the same email address." },
      { h3: "Every visit" },
      { p: "The IP address a request comes from is used in memory to limit repeated sign-ins and messages. A failed sign-in is counted against a fingerprint of the address typed, and the count goes within the hour." },
      owner("Whether the web server or Cloudflare keeps a log of visits, and for how long. This can’t be read from the site’s code."),
    ] },
    { id: "use", toc: "How we use it", title: "How we use it", review: "owner", blocks: [
      { ul: [
        "To review applications and run membership, the directory, the newsfeed, chat, events, bookings and payments.",
        "To answer your messages.",
        "To send the emails the site sends, and the newsletter if you asked for it. Emails you can do without carry a one-click unsubscribe.",
        "To keep the site safe: signing you in and limiting repeated attempts.",
      ] },
      { p: "There is no advertising on this site." },
      owner("Whether Cloudflare Web Analytics stays on (Cloudflare has been adding its script to pages). If it does, this page must name it; if not, this page can say there are no analytics."),
    ] },
    { id: "sees", toc: "Who can see it", title: "Who can see it", review: "owner", blocks: [
      { ul: [
        [b("Your application"), " is read by the club’s admins, never by other members."],
        [b("Your card and profile"), " are seen by approved members, as far as their plan reaches, and by admins, only while “Show me in the member directory” is on. You choose who reads each part of your profile."],
        [b("Visitors"), " see your name and portrait on the public directory page only if you say yes to that separately on your account page. The founder and leads who agreed to be named are also named on the site."],
        [b("Your newsfeed posts"), " are seen by the members of your constellation and by admins, unless you choose all members or anyone with the link. ", b("Your chat messages"), " are seen by the members who can open that room and by admins; a private room is closed to everyone, admins too, until they join it."],
        [b("Your published articles"), " are seen by members and admins, unless you choose only your constellation or anyone with the link."],
        [b("If you choose “Anyone with the link”"), ", people outside the Collective can read that post or article, with your name and its photos, without signing in. Comments and likes stay with members, and you can change your choice at any time."],
        [b("The admins’ log"), " records what each admin did by id, never by your name or address, and is never changed or deleted."],
      ] },
      owner("Who inside the Collective can see applications, member records and messages, by role."),
    ] },
    { id: "services", toc: "Outside services", title: "Outside services", review: "owner", blocks: [
      { p: "These services handle some of your information so the site can run:" },
      { ul: [
        [b("Cloudflare"), " carries all traffic to the site, so it sees your IP address and the pages you ask for. It also sends the site’s email and holds encrypted copies of our backups."],
        [b("Stripe"), " takes every payment. It holds your name, email address, card and invoices."],
        [b("Beehiiv"), " sends the newsletter and holds its subscribers’ addresses."],
        [b("Google"), " knows when you sign in with Google. The club’s own mailbox is also at Google."],
        [b("OpenFreeMap"), " draws the maps on the account and directory pages, so it sees your IP address when one loads."],
        [b("Luma and Partiful"), " take the RSVPs for some events, under their own privacy policies. Luma’s form loads on our page only after you tap for it."],
        [b("Fireworks AI"), " runs the AI model behind the admin assistant, so it receives what the admins ask and the club records the assistant reads to answer: members’ names, addresses, applications and the like. It also receives any event flyer an admin asks the assistant to read."],
        [b("Apple, Google, Mozilla or Microsoft"), ", whichever makes your browser, delivers notifications to devices you turn them on for. They carry a link and no name or message."],
      ] },
      owner("The company that hosts the Collective’s server, where the database, photos and Cal are kept."),
      owner("The AI writing help and “You both” summaries, which send members’ own words to Anthropic, are off unless the club turns them on. If they will be on, say so here, and whether a member can opt out."),
      owner("Private messages between two members are off until the club turns them on. If they will be on, say so here: the words, times and read marks are kept by a separate service on Cloudflare with its database at Neon, no admin can read a conversation, a member can report one message to the admins, and a conversation is erased for both members when either deletes her account."),
      owner("Whether information is ever shared beyond these services, for instance with sponsors or partners, or sold."),
      owner("The member list the Collective keeps in Notion: what it holds about members, and that Notion is one of these services."),
    ] },
    { id: "cookies", toc: "Cookies", title: "Cookies and your browser", review: "owner", blocks: [
      { ul: [
        [b("Signing in"), ": one cookie keeps you signed in, for up to seven days since you last used the site; signing out removes it. A second lasts a few minutes while you sign in with Google."],
        [b("The preview PIN"), ": while the site is a private preview, a cookie remembers for 30 days that you entered the PIN."],
        [b("On your own device"), ": the draft of an unfinished application, your RSVP or waitlist place, and whether you closed the welcome note on your account page."],
      ] },
      { p: "None of these is used for advertising." },
    ] },
    { id: "keep", toc: "How long we keep it", title: "How long we keep it", review: "owner", blocks: [
      { p: "The site deletes these on its own:" },
      { ul: [
        [b("Accounts never confirmed"), ": 30 days after they were made, unless an admin has acted on them. A draft account we prepared for you is kept until you accept it or we remove it."],
        [b("Waitlist places"), ", and ", b("the name and email address on a ticket"), ": 30 days after the event ends."],
        [b("Emails the site sent"), ": 30 days after sending."],
        [b("Notifications on the bell"), ": 90 days."],
        [b("Nightly backups"), ": about 30 days."],
      ] },
      owner("How long to keep each of these, which nothing deletes on its own today: declined applications, draft accounts nobody accepts, contact and other form messages, invitations sent to guests, RSVPs and bookings in Cal, former members’ records, and payment records."),
    ] },
    { id: "delete", toc: "Deleting your account", title: "Deleting your account", review: "owner", blocks: [
      { p: ["You can delete your account yourself, under Account settings on your ", ACCOUNT, ". An admin’s account can’t be deleted that way."] },
      { p: "Deleting it removes, for good, what this site keeps about you by your account or your email address: your account and profile, your photos, posts and messages, your applications, any record carried over from the club’s earlier systems, and the messages and form answers sent with your address. If you pay for your membership, it ends then, and nothing you’ve paid, tickets included, is refunded by deleting your account: if you’re owed a refund, write to us first. We also ask Beehiiv to delete you from the newsletter." },
      { p: "Some copies outlast it: backups, for about 30 days; Cal’s record of the events you signed up for; the amounts, dates and Stripe’s reference numbers of your payments, without your name; the admins’ log, which holds an id and never your name or address; and email in the club’s own mailbox." },
      owner("What happens to your record at Stripe when you delete your account."),
      owner("Whether the admin assistant’s own copy of a conversation is deleted when the site ends it (within 30 days). This must be checked on the server before it is promised."),
    ] },
    { id: "rights", toc: "Your choices", title: "Your choices", review: "owner", blocks: [
      { ul: [
        ["Change your profile, who sees it, and whether you are in the directory, on your ", ACCOUNT, "."],
        ["Choose which emails and notifications you get, on your ", { to: "/account/notifications", text: "notifications page" }, "."],
        "Unsubscribe from the newsletter with the link in any issue.",
        ["Ask us anything else through the ", CONTACT_FORM, "."],
      ] },
      owner("How to ask for a copy or a correction of what we hold, and how soon we answer."),
      lawyer("Which privacy laws apply to the Collective, and the rights they give."),
    ] },
    { id: "age", toc: "Age", title: "Age", blocks: [
      owner("The youngest age at which someone can apply."),
      lawyer("What this page must say about children’s information."),
    ] },
    { id: "changes", toc: "Changes", title: "Changes to this page", blocks: [EFFECTIVE] },
  ],
};

export const terms: LegalDoc = {
  title: "Terms of membership",
  lede: "How membership works: applying, plans and payments, your account, the directory, what you post, events and leaving.",
  sections: [
    { id: "who", toc: "Who these terms are with", title: "Who these terms are with", review: "lawyer", blocks: [
      owner("The legal name of the entity members contract with, what kind of entity it is, the state it is formed in, and its address for legal notices."),
      lawyer("How a member accepts these terms (for instance a box she ticks when she applies or pays) and what record of it is kept. The site asks for no such acceptance today."),
      { p: ["See also our ", CONDUCT, " and our ", PRIVACY, "."] },
    ] },
    { id: "membership", toc: "Joining", title: "Joining", review: "owner", blocks: [
      { ul: [
        ["You apply with the ", { to: "/join", text: "membership application" }, ". A person reads every application, and the club’s admins decide."],
        "You can create an account before you’re approved; the members’ pages open once you are.",
      ] },
      owner("Who can join: the places members live or work in, and the youngest age."),
      owner("Whether and when someone who was declined can apply again."),
    ] },
    { id: "payment", toc: "Plans and payments", title: "Plans and payments", review: "lawyer", blocks: [
      { ul: [
        ["Guest is free. Member and Business are paid yearly, at the prices on the ", { to: "/membership", text: "membership page" }, "."],
        "Your card is saved when you apply, and your first payment is taken when you’re approved. If you’re already a member, it is taken when you save your card.",
        "Founding terms, for the members who have them, are the ones on the membership page.",
        `Every plan renews automatically. We email you a reminder ${RENEWAL_NOTICE_DAYS} days before each renewal.`,
        ["You can cancel on your ", { to: "/account/billing", text: "billing page" }, " or by writing to ", CLUB, ". Your membership then runs to the end of the year you’ve paid for."],
        `A yearly payment is refunded in full within ${REFUND_DAYS} days if you haven’t attended an included event.`,
        "What you pay to upgrade from Member to Business isn’t refunded.",
        "There is no refund when a membership is ended for breaking the code of conduct.",
      ] },
      lawyer("The automatic-renewal and refund wording, and how consent to renewal is asked for at checkout."),
      owner("Whether sales tax applies to membership."),
    ] },
    { id: "account", toc: "Your account", title: "Your account", review: "owner", blocks: [
      { p: ["An account is for one person. Keep your password to yourself, and tell us through the ", CONTACT_FORM, " if you think someone else has got in."] },
    ] },
    { id: "directory", toc: "The directory", title: "The directory", review: "owner", blocks: [
      { p: "The member directory is for approved members. You’re in it only while “Show me in the member directory” is on, and you can turn it off at any time." },
      DIRECTORY_RULE,
    ] },
    { id: "posts", toc: "What you post", title: "What you post", review: "lawyer", blocks: [
      { ul: [
        "You can delete your own posts, replies and messages. Admins can delete any they can read.",
        `You can change the words of your own newsfeed post for ${EDIT_MINUTES} minutes after posting, unless it has a poll; it is then marked as edited.`,
        "You can report a newsfeed post to the admins. They see your reason, not your name.",
        "You choose who can see each newsfeed post and article: your constellation, all members, or anyone with the link.",
        "You can use your own photo in the member directory.",
        "Member headshots taken by The Women’s Collective are its property and may not be copied or used on any other platform without our written permission.",
      ] },
      lawyer("Who owns what members post, and what the Collective may do with it."),
      lawyer("The headshot license: what a member may do with her own headshot, and what the Collective may."),
    ] },
    { id: "events", toc: "Events", title: "Events", review: "owner", blocks: [
      { ul: [
        "Each event takes RSVPs in one place: on this site, or on Partiful or Luma, whose own terms then apply.",
        "Some events are for members only, and some sell tickets. When an event is full you may be able to join its waitlist.",
        "A ticket isn’t refunded when you can’t go. If we can’t save your seat, or the event is cancelled, it is refunded in full.",
      ] },
      owner("Rules at events, such as guests, age and alcohol."),
      owner("How photos taken at events are used, and how to opt out."),
      lawyer("The event waiver: whether these terms include one, and its wording. The guest waiver is separate; an admin writes it on the site."),
    ] },
    { id: "ending", toc: "Ending membership", title: "Ending membership", review: "lawyer", blocks: [
      { p: ["You can leave at any time by deleting your account; the ", PRIVACY, " says what that removes. Nothing you’ve paid, tickets included, is refunded by deleting it: if you’re owed a refund, write to us first."] },
      owner("What happens to a member’s profile, posts and photos when she cancels but keeps her account, and by when. The membership page says they are removed within 30 days; nothing on the site does that on its own yet."),
      lawyer("When and how the Collective can end a membership, and whether that person can return."),
    ] },
    { id: "liability", toc: "Liability", title: "Liability", blocks: [
      lawyer("Limits on the Collective’s liability, any disclaimers, and any indemnity."),
    ] },
    { id: "law", toc: "Governing law and disputes", title: "Governing law and disputes", blocks: [
      lawyer("Which state’s law applies, and how and where disputes are settled."),
    ] },
    { id: "questions", toc: "Questions and changes", title: "Questions and changes", review: "owner", blocks: [
      { p: ["Ask us anything about these terms through the ", CONTACT_FORM, " or at ", CLUB, "."] },
      EFFECTIVE,
    ] },
  ],
};

export const codeOfConduct: LegalDoc = {
  title: "What we expect of each other",
  lede: "How members treat each other, the rule that keeps the directory useful, and what to do when something goes wrong.",
  sections: [
    { id: "expect", toc: "What we expect", title: "What we expect", review: "owner", blocks: [
      { p: "Show up. Give first. Say the real thing rather than the polished thing. Keep what’s said in a room in that room unless you’re told otherwise." },
    ] },
    { id: "guidelines", toc: "The community guidelines", title: "The community guidelines", review: "owner", blocks: [
      { p: "The membership application asks everyone who applies to agree to each of these:" },
      { ul: GUIDELINES },
    ] },
    { id: "directory", toc: "The directory rule", title: "The directory rule", review: "owner", blocks: [DIRECTORY_RULE] },
    { id: "never", toc: "What isn’t tolerated", title: "What isn’t tolerated", blocks: [
      owner("The behavior that breaks this code, such as harassment and discrimination, in the Collective’s own words."),
    ] },
    { id: "report", toc: "Reporting something", title: "Reporting something", review: "owner", blocks: [
      { p: ["Write to us through the ", CONTACT_FORM, " and choose “Reporting conduct” as the topic. It reaches the club’s admins."] },
      { p: [b("If you’re in immediate danger, call 911 first.")] },
      owner("Who handles reports, who handles one about them, whether there is a separate email address, and how soon we answer."),
    ] },
    { id: "next", toc: "What happens next", title: "What happens next", blocks: [
      owner("What can happen after a report, from a warning to the end of a membership."),
      owner("How to appeal, by when, and who decides."),
      lawyer("A check of the outcomes and the appeal against the terms on ending a membership."),
    ] },
    { id: "changes", toc: "Changes", title: "Changes to this page", blocks: [EFFECTIVE] },
  ],
};

export const LEGAL_DOCS: Record<LegalPath, LegalDoc> = { "/privacy": privacy, "/terms": terms, "/code-of-conduct": codeOfConduct };

export interface OpenItem { section: string; who: Reviewer; kind: "supply" | "approve"; what: string }

/** Everything a page still waits on, in page order: each gap to fill and each section to approve. Empty once it is final. */
export const openItems = (doc: LegalDoc): OpenItem[] =>
  doc.sections.flatMap((s) => [
    ...(s.review ? [{ section: s.title, who: s.review, kind: "approve" as const, what: s.title }] : []),
    ...s.blocks.flatMap((x) => ("needs" in x ? [{ section: s.title, who: x.needs, kind: "supply" as const, what: x.what }] : [])),
  ]);
