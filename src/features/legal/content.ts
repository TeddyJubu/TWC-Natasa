// The legal pages (/privacy, /terms, /code-of-conduct) as data, rendered by LegalPage. Every statement about the
// system is checked against the code (docs/LEGAL-PAGES-REQUIRED.md, "What the drafts say"); everything only the owner
// or an attorney can say comes from facts.ts. A section or block that needs a fact still null is left out, and the
// page names the sections it left out while it is a draft.

import { GUIDELINES } from "@/features/applications/schema";
import { FACTS, type FactKey, type LegalFacts, type Words } from "./facts";
import { legalHeads, type LegalHeadText } from "./heads";

/** A run of text: plain, a bold lead-in, an in-app link or an email address. */
export type Inline = string | { strong: string } | { href: string; text: string } | { mailto: string };
export type Rich = string | readonly Inline[];
export type Block = { p: Rich } | { h3: string } | { ul: readonly Rich[] };
export interface LegalSection {
  id: string;
  /** Its label under "On this page". */
  toc: string;
  title: string;
  blocks: readonly Block[];
}
export interface LegalDoc {
  title: string;
  lede: string;
  head: LegalHeadText;
  sections: readonly LegalSection[];
  /** Sections left out because a fact they need is still null, with the facts they wait on. */
  omitted: readonly { title: string; missing: readonly FactKey[] }[];
  effectiveDate: string | null;
}

type Have<K extends FactKey> = { [P in K]: NonNullable<LegalFacts[P]> };
type Head = { id: string; toc: string; title: string };
type Built = { section: LegalSection } | { omitted: { title: string; missing: FactKey[] } };

const b = (strong: string) => ({ strong });
const link = (href: string, text: string) => ({ href, text });
const CONDUCT = link("/code-of-conduct", "code of conduct");
const PRIVACY = link("/privacy", "privacy policy");

/** Owner prose as blocks: a string is a paragraph, a list is a bulleted list. */
const words = (value: Words): Block[] => (typeof value === "string" ? [{ p: value }] : [{ ul: value }]);

const missing = (facts: LegalFacts, keys: readonly FactKey[]) => keys.filter((key) => facts[key] === null);

/** The blocks "build" makes from "keys", or none while any of them is null. */
function need<K extends FactKey>(facts: LegalFacts, keys: readonly K[], build: (f: Have<K>) => readonly Block[]): readonly Block[] {
  return missing(facts, keys).length ? [] : build(facts as unknown as Have<K>);
}

/** A whole section that needs "keys": left out, and named as left out, while any of them is null. */
function section<K extends FactKey>(facts: LegalFacts, head: Head, keys: readonly K[], build: (f: Have<K>) => readonly Block[]): Built {
  const gaps = missing(facts, keys);
  if (gaps.length) return { omitted: { title: head.title, missing: gaps } };
  return { section: { ...head, blocks: build(facts as unknown as Have<K>) } };
}

/** A section about the system itself; some of its blocks may still need a fact (through "need"). */
const always = (head: Head, blocks: readonly (Block | readonly Block[])[]): Built => ({
  section: { ...head, blocks: blocks.flatMap((x): readonly Block[] => ("length" in x ? x : [x])) },
});

function doc(facts: LegalFacts, text: { title: string; lede: string; head: LegalHeadText }, built: readonly Built[]): LegalDoc {
  return {
    ...text,
    sections: built.flatMap((x) => ("section" in x ? [x.section] : [])),
    omitted: built.flatMap((x) => ("omitted" in x ? [x.omitted] : [])),
    effectiveDate: facts.effectiveDate,
  };
}

export function buildPrivacy(facts: LegalFacts): LegalDoc {
  return doc(facts, {
    title: "What we hold, and why",
    lede: "What this site collects, where it is kept, who sees it, which outside services touch it, and how to ask us about it.",
    head: legalHeads.privacy,
  }, [
    section(facts, { id: "who", toc: "Who we are", title: "Who we are" }, ["entityName", "entityType", "entityState", "privacyEmail", "noticeAddress"], (f) => [
      { p: "The Women’s Collective (“the Collective”, “we”) is run by " + f.entityName + ", " + f.entityType + " formed in " + f.entityState + ". We run this site, its member directory and its events." },
      { p: ["Privacy questions and requests go to ", { mailto: f.privacyEmail }, ". Post goes to " + f.noticeAddress + "."] },
    ]),
    always({ id: "collect", toc: "What we collect", title: "What we collect" }, [
      { h3: "When you apply" },
      { ul: [
        "Your name, email address and phone number, and a preferred name and pronouns if you give them.",
        "Where you’re based: the neighborhood you type, the area you apply through and your connection to it. We never ask for a street address.",
        "Your business, role, website and social profiles if you give them; your story, industry, what you want from the community and how you’d support other members; how you heard about us and who referred you; and your other answers on the form.",
        "Whether you’d like to partner with us or get the newsletter, your agreement to the community guidelines, and the name and date you sign with.",
        "While you fill the form in, your browser keeps a draft of your answers on your own device so nothing is lost; the draft is never sent to us. The signature, date, consents and newsletter answer are never kept in it, and it is cleared when you send the form or after 30 days.",
      ] },
      { h3: "When you create an account" },
      { ul: [
        "Your name, email address and password. The password is stored only as a one-way hash.",
        "If you sign in with Google (offered only when it is switched on), Google gives us your name, email address and, if you have one, the address of your Google profile picture.",
        "For each signed-in session: when it started and when it expires, and the IP address and browser it started from.",
        "If you turn on a second factor (an authenticator app; admins must), its secret and your backup codes.",
      ] },
      { h3: "Your member profile" },
      { ul: [
        "What you or an admin put on your card: name, role, business, neighborhood, specialty, bio, who you’d like to meet, website, portrait, business logo and card colour; and, set only by admins, your membership status, catalogue number and member-since date.",
        "When you’re approved, the blank fields of your card are filled from your application as a private draft. Your phone number and consents are never copied, and nothing is shown to anyone until you choose to be listed in the directory.",
        "Images you upload are resized in your browser, checked, and stored without their metadata, location included; a photo keeps only which way up it goes.",
        "Your account page shows a map pinned at the centre of your neighborhood, never at an address.",
        "If you ask for a headshot session from your account: the date and time you prefer and any note.",
      ] },
      { h3: "The newsfeed" },
      { ul: ["Your posts, up to four photos on each with any description you write, and your replies and loves."] },
      { h3: "Events and bookings" },
      { ul: [
        "When you RSVP on this site: your name, email address, answer, how many guests you bring and any note for the host. When you join a full event’s waitlist: your name and email address. When you book a time: your name, email address, any guests’ email addresses and your notes.",
        "RSVPs and bookings are kept in Cal, the scheduling software we run on our own server. When you RSVP without signing in, your IP address is passed to Cal with it, and we email you a link to change your answer; we keep only a fingerprint of that link, and it stops working when the event ends.",
        "Your browser remembers your RSVP or waitlist place for an event on your own device, so the page can show it to you again.",
      ] },
      { h3: "The members’ calendar link" },
      { ul: ["If you subscribe to the members’ calendar, we keep only a fingerprint (a SHA-256 hash) of your private link, never the link itself. Anyone you give the link to can see members’ events, and you can replace it or turn it off at any time."] },
      { h3: "When you write to us" },
      { ul: [
        "The contact form keeps your name, email address, topic and message; the partnership form your name, email address, business, the kind of collaboration and your message. Both are kept in our admin inbox and emailed to the club, and you get a short confirmation.",
        "Other forms on this site (at addresses starting /f/) keep your answers to that form’s questions. If the form is set to confirm, you get an email naming the form, never repeating your answers.",
        "Spotlight and member-review forms open from a personal link an admin sends you. We keep your answers, and only a fingerprint of the link, which works once.",
      ] },
      { h3: "The newsletter" },
      { ul: ["Only if you tick the box (on the application, on the newsletter form or on another form that asks) does your email address go to Beehiiv, which sends the newsletter; from the application, your name goes too. We keep a record of each address we have sent so it is never sent again, even after you unsubscribe."] },
      { h3: "Email the site sends" },
      { ul: ["Each email the site sends you (confirmations, event changes, decisions) is queued with your address and the message, sent, and the record deleted 30 days later."] },
      { h3: "Records from before this site" },
      { ul: ["Members and newsletter subscribers from the club’s earlier membership system and newsletter list were carried over, so the club can recognise you when you create an account with the same email address."] },
      { h3: "Every visit" },
      { ul: [
        "The IP address a request comes from is used in memory to limit how many sign-ins, applications and messages one address can send in a few minutes. It isn’t stored with what you send, and neither the site nor the web server in front of it keeps a log of the pages you visit.",
        "A failed sign-in or a wrong preview PIN is counted against a fingerprint of the address or PIN tried, never the address itself, and the count is deleted when its window ends, within the hour.",
      ] },
    ]),
    always({ id: "use", toc: "How we use it", title: "How we use it" }, [
      { ul: [
        "To review applications and run membership: approving, declining and keeping the member records.",
        "To run the member directory, the newsfeed, events, bookings and the members’ calendar.",
        "To answer your messages and read your form answers.",
        "To send the emails the site sends: confirming your email address, resetting a password, a confirmation when you send a form or RSVP, the decision on your application, and news of an event you answered being cancelled or moved.",
        "To send the newsletter, only if you asked for it.",
        "To keep the site safe: signing you in and limiting repeated attempts.",
      ] },
      { p: "There is no analytics or advertising on this site, and nothing about your visit is used to build a profile of you." },
    ]),
    always({ id: "sees", toc: "Who can see it", title: "Who can see it" }, [
      { ul: [
        [b("Your application"), " is read by the club’s admins. It is never shown to other members, including anyone you named as a referrer."],
        [b("Your directory card"), " is seen only by approved members and admins, and only once you turn on “Show me in the member directory”. The directory is members-only: no card is on the public website or in search engines. Your portrait is seen by you, the admins, and members while you’re listed."],
        [b("Your newsfeed posts"), " are seen by approved members and admins. If you’re not listed in the directory, your posts show your initials instead of your portrait. Anyone who stops being a member drops out of the feed with her posts."],
        [b("The constellation pages"), " show members from a roster the club keeps, which only approved members and admins see. Visitors see only the names of the founder and leads who agreed to be named."],
        [b("The admin assistant"), " answers the admins’ questions from the club’s records. It can’t change anything itself; an admin confirms every change."],
        [b("The admins’ log"), " records what each admin did (approving, declining, removing and the like) by id, never by your name or address, and it is never changed or deleted."],
      ] },
      need(facts, ["internalAccess"], (f) => [{ h3: "Inside the club" }, ...words(f.internalAccess)]),
    ]),
    always({ id: "services", toc: "Outside services", title: "Outside services" }, [
      { p: "These services handle some of your information to run the site. Each gets only what its job needs." },
      { ul: [
        [b("Cloudflare"), " carries all traffic to the site, so it sees your IP address and the pages you ask for. Cloudflare Email Sending sends every email from the site and from Cal (RSVP and booking emails), so it receives your email address and the message. Cloudflare R2 holds the off-site copies of the nightly backup."],
        [b("Beehiiv"), " sends the newsletter and holds the addresses of the people who asked for it."],
        [b("Google"), ": if you sign in with Google, Google knows you did. If you add the members’ calendar or the club’s public calendar to Google Calendar, Google fetches it from us."],
        [b("OpenFreeMap"), " provides the map on your account page, so it sees your IP address when the map loads."],
        [b("Luma and Partiful"), ": when an event takes its RSVPs there, its button opens their site, under their own privacy policies. Luma’s form loads on our page only after you tap “RSVP here”."],
        [b("Anthropic"), ": the admins’ questions to the admin assistant and the club records it reads to answer them (members’ names, applications and the like) go to Anthropic to write the answer. The site ends every conversation within 30 days; what Anthropic keeps is under Anthropic’s own terms."],
        [b("Better Stack"), " checks every few minutes that the site answers. It asks for one status address and sees nothing about you."],
      ] },
      need(facts, ["serverHost"], (f) => [{ p: [b("Our server"), " is rented from " + f.serverHost + ". The database, uploaded images and Cal live on it, and only the club can read them."] }]),
      { p: "Fonts, photos and event pictures are served from our own server, so no font or image service sees your visit." },
      need(facts, ["otherSharing"], (f) => words(f.otherSharing)),
    ]),
    always({ id: "cookies", toc: "Cookies", title: "Cookies and your browser" }, [
      { ul: [
        [b("__Secure-better-auth.session_token"), " keeps you signed in. It is set when you sign in and lasts seven days, renewed while you use the site; signing out removes it."],
        [b("__Secure-better-auth.state"), " is set for five minutes while you sign in with Google, to finish the sign-in safely."],
        [b("twc_pin"), " is set only while the site is a private preview, after you enter the preview PIN. It holds a fingerprint of the PIN, not the PIN, for 30 days."],
        "Your browser also keeps, on your own device: the draft of an unfinished application, your RSVP or waitlist place for an event, and whether you closed the welcome note on your account page.",
      ] },
      { p: "None of these is used for tracking or advertising, and no other company sets a cookie through this site." },
    ]),
    always({ id: "keep", toc: "How long we keep it", title: "How long we keep it" }, [
      { p: "The site deletes these on its own:" },
      { ul: [
        [b("Accounts never confirmed"), ": 30 days after they were made, unless an admin has acted on them."],
        [b("Waitlist places"), ": 30 days after the event ends."],
        [b("Links to change a guest’s RSVP"), ": when the event ends."],
        [b("Records of email sent"), ": 30 days after sending."],
        [b("Failed sign-in counts"), ": when their window ends, within the hour."],
        [b("Admin assistant conversations"), ": within 30 days."],
        [b("Backups"), ": 30 days (see “Deleting your account”)."],
      ] },
      need(facts, ["retentionDeclined", "retentionFormerMembers", "retentionMessages", "retentionFormAnswers", "retentionEvents"], (f) => [
        { p: "Everything else is kept until you delete your account, or:" },
        { ul: [
          [b("Declined applications"), ": " + f.retentionDeclined],
          [b("Records of former members"), ": " + f.retentionFormerMembers],
          [b("Contact and partnership messages"), ": " + f.retentionMessages],
          [b("Form answers"), ": " + f.retentionFormAnswers],
          [b("RSVPs and bookings in Cal"), ": " + f.retentionEvents],
        ] },
      ]),
    ]),
    always({ id: "delete", toc: "Deleting your account", title: "Deleting your account" }, [
      { p: ["You can delete your account yourself, from the Membership card on your ", link("/account", "account page"), ". A password account asks for its password; an account that signs in only with Google must have signed in within the last day. Admin accounts can’t be deleted this way."] },
      { p: "Deleting it removes, straight away and for good, everything the site keeps about you by your account or your email address: your account, sessions and second factor, your profile and card, your portrait, logo and newsfeed photos, your posts, replies and loves, your members’ calendar link, your personal links and the Spotlight and review answers sent through them, your headshot request, your waitlist places, every application (declined ones too), any record carried over from the club’s earlier system, the messages and form answers sent with your address, email waiting to be sent to you, and our record of your newsletter sign-up. We also ask Beehiiv to delete your subscription; if that keeps failing, the admins see it and finish it." },
      { p: "Some copies outlast it: Cal keeps its record of the events you signed up for (your upcoming ones changed to “can’t go”), admin assistant conversations end within 30 days, and the admins’ log of their own actions keeps an id, never your name or address." },
      { p: "Backups: the server copies everything every night and keeps each copy for 30 days. Those copies are also kept off the server, in Cloudflare R2, where each is locked for 30 days and deleted after 31. A copy of the database is also taken before each update of the site and kept until 20 newer ones replace it. What you delete stays in those copies until they expire; we use them only to recover the site." },
    ]),
    always({ id: "rights", toc: "Your choices", title: "Your choices" }, [
      { p: "Without asking anyone, you can:" },
      { ul: [
        ["Edit your card, change your portrait and logo, and turn your directory listing on or off, on your ", link("/account", "account page"), "."],
        "Delete your own newsfeed posts and replies.",
        "Replace or turn off your members’ calendar link.",
        "Unsubscribe from the newsletter with the link in any issue.",
        "Turn a second factor on or off for your sign-in.",
        "Delete your account, as above.",
      ] },
      { p: ["To change the email address on your account, ask us: it links your applications, RSVPs and newsletter subscription. You can always reach us through the ", link("/contact", "contact form"), "."] },
      need(facts, ["privacyEmail", "responseTime"], (f) => [
        { p: ["To see what we hold about you, have something corrected, or have something deleted that deleting your account leaves, write to ", { mailto: f.privacyEmail }, ". We answer within " + f.responseTime + "."] },
      ]),
    ]),
    section(facts, { id: "age", toc: "Age", title: "Age" }, ["minimumAge"], (f) => [
      { p: "Membership is for people aged " + f.minimumAge + " and over. This site isn’t meant for anyone younger." },
    ]),
    section(facts, { id: "law", toc: "Your rights under the law", title: "Your rights under the law" }, ["privacyLaw"], (f) => words(f.privacyLaw)),
    section(facts, { id: "changes", toc: "Changes", title: "Changes to this page" }, ["effectiveDate"], (f) => [
      { p: "This page has been in effect since " + f.effectiveDate + ". When it changes, that date changes with it." },
    ]),
  ]);
}

export function buildTerms(facts: LegalFacts): LegalDoc {
  return doc(facts, {
    title: "Terms of membership",
    lede: "What you agree to when you apply, make an account, join, post or come to an event.",
    head: legalHeads.terms,
  }, [
    section(facts, { id: "who", toc: "Who these terms are with", title: "Who these terms are with" }, ["entityName", "entityType", "entityState", "noticeAddress"], (f) => [
      { p: "These terms are between you and " + f.entityName + ", " + f.entityType + " formed in " + f.entityState + ", which runs The Women’s Collective (“the Collective”, “we”)." },
      { p: ["By applying, creating an account or coming to an event, you agree to these terms, our ", CONDUCT, " and the ", PRIVACY, ". Legal notices go to " + f.noticeAddress + "."] },
    ]),
    always({ id: "membership", toc: "Membership", title: "Membership" }, [
      { ul: [
        ["You apply with the ", link("/join", "membership application"), ". A person reads every application, and the club’s admins decide."],
        "Only admins can approve, decline or change a membership; nobody approves herself. When you’re approved you get a catalogue number and a member-since date.",
        "You can create an account before you’re approved; your profile opens once you are.",
      ] },
      need(facts, ["memberGeography"], (f) => [{ h3: "Who can join" }, ...words(f.memberGeography)]),
      need(facts, ["minimumAge"], (f) => [{ p: "You must be " + f.minimumAge + " or over to apply." }]),
      need(facts, ["feeAndRefunds"], (f) => [
        { h3: "Cost" },
        { p: ["The prices are the ones shown on the ", link("/membership", "membership page"), " when you join."] },
        ...words(f.feeAndRefunds),
      ]),
      need(facts, ["headshotCost"], (f) => [{ h3: "Directory headshots" }, ...words(f.headshotCost)]),
    ]),
    always({ id: "account", toc: "Your account", title: "Your account" }, [
      { ul: [
        "An account is for one person. Confirm your email address, keep your password to yourself, and tell us if you think someone else has got in.",
        "You can sign in with a password, or with Google when that is offered.",
        ["To change your email address, ask us through the ", link("/contact", "contact form"), ". You can delete your account yourself on your ", link("/account", "account page"), "."],
      ] },
    ]),
    always({ id: "directory", toc: "The directory", title: "The directory" }, [
      { p: "The member directory is for approved members only. You’re in it only once you turn on “Show me in the member directory”, and you can turn it off at any time." },
      { p: [b("The directory is not a mailing list."), " Members’ details are there so people can connect, never so anyone can broadcast. No bulk outreach, no cold pitching, no adding people to lists they didn’t join. Protect other members’ personal and business information."] },
    ]),
    always({ id: "posts", toc: "What you post", title: "What you post" }, [
      { ul: [
        "The newsfeed is for approved members and admins. Posts are plain text with up to four photos, and a photo’s description is what someone using a screen reader hears.",
        "You can delete your own posts and replies; there is no editing. Admins can delete any post or reply.",
        "Only post what you have the right to share.",
        "Member headshots are the property of The Women’s Collective and may not be copied or used on any other platform without our written permission.",
      ] },
      need(facts, ["postsOwnership"], (f) => words(f.postsOwnership)),
    ]),
    always({ id: "events", toc: "Events", title: "Events" }, [
      { ul: [
        "Each event takes RSVPs in one place: on this site, or on Partiful or Luma, whose own terms then apply.",
        "Some events are for members only. When an event is full you can join its waitlist.",
        "If an event you answered is cancelled, or its time or place changes, we email you.",
      ] },
      need(facts, ["eventRules"], (f) => [{ h3: "At events" }, ...words(f.eventRules)]),
      need(facts, ["photoPolicy"], (f) => [{ h3: "Photos" }, ...words(f.photoPolicy)]),
    ]),
    always({ id: "ending", toc: "Ending membership", title: "Ending membership" }, [
      { p: ["You can leave at any time by deleting your account; the ", PRIVACY, " says what that removes."] },
      need(facts, ["membershipEnding"], (f) => words(f.membershipEnding)),
    ]),
    section(facts, { id: "liability", toc: "Liability", title: "Liability" }, ["liability"], (f) => words(f.liability)),
    section(facts, { id: "indemnity", toc: "Indemnity", title: "Indemnity" }, ["indemnity"], (f) => words(f.indemnity)),
    section(facts, { id: "law", toc: "Governing law and disputes", title: "Governing law and disputes" }, ["governingLaw", "disputes"], (f) => [...words(f.governingLaw), ...words(f.disputes)]),
    always({ id: "questions", toc: "Questions", title: "Questions" }, [
      { p: ["Ask us anything about these terms through the ", link("/contact", "contact form"), " or at ", { mailto: "info@thewomenscollective.club" }, "."] },
      need(facts, ["effectiveDate"], (f) => [{ p: "These terms have been in effect since " + f.effectiveDate + "." }]),
    ]),
  ]);
}

export function buildConduct(facts: LegalFacts): LegalDoc {
  return doc(facts, {
    title: "What we expect of each other",
    lede: "How members treat each other, the rule that keeps the directory useful, and what to do when something goes wrong.",
    head: legalHeads.codeOfConduct,
  }, [
    always({ id: "expect", toc: "What we expect", title: "What we expect" }, [
      { p: "Show up. Give first. Say the real thing rather than the polished thing. Keep what’s said in a room in that room unless you’re told otherwise." },
    ]),
    always({ id: "guidelines", toc: "The community guidelines", title: "The community guidelines" }, [
      { p: "Every member accepted each of these when she applied:" },
      { ul: GUIDELINES },
    ]),
    always({ id: "directory", toc: "The directory rule", title: "The directory rule" }, [
      { p: [b("The directory is not a mailing list."), " Members’ details are there so people can connect, never so anyone can broadcast. No bulk outreach, no cold pitching, no adding people to lists they didn’t join."] },
    ]),
    section(facts, { id: "never", toc: "What isn’t tolerated", title: "What isn’t tolerated" }, ["conductRules"], (f) => words(f.conductRules)),
    always({ id: "report", toc: "Reporting something", title: "Reporting something" }, [
      { p: ["Write to us through the ", link("/contact", "contact form"), " and choose “Reporting conduct” as the topic. It reaches the club’s admin inbox."] },
      need(facts, ["conductEmail"], (f) => [{ p: ["Or email ", { mailto: f.conductEmail }, "."] }]),
      need(facts, ["reportHandlers"], (f) => words(f.reportHandlers)),
      { p: [b("If you’re in immediate danger, call 911 first."), " Tell us afterwards, when you’re safe."] },
    ]),
    section(facts, { id: "next", toc: "What happens next", title: "What happens next" }, ["conductOutcomes"], (f) => words(f.conductOutcomes)),
    section(facts, { id: "appeal", toc: "Appeals", title: "Appeals" }, ["appeal"], (f) => words(f.appeal)),
  ]);
}

/** The three documents as the facts stand. */
export const privacy = buildPrivacy(FACTS);
export const terms = buildTerms(FACTS);
export const codeOfConduct = buildConduct(FACTS);
