// Showcase only: invented mail, automations and Eve conversations for the admin tools' specimens. Every person is made
// up and every address is at example.test; nothing here came from the club's mailbox or its members.
import type { MailDetail, MailOverview, MailSummary, MailThread, MailView } from "@/features/mail/mail.server";
import { mailOverviewQuery, mailThreadQuery } from "@/features/mail/queries";
import type { Graph } from "@/features/automations/graph";
import { says } from "@/features/automations/story";
import type { Automation, AutomationRun, AutomationSummary, RunsPage } from "@/features/automations/types";
import { automationOptionsQuery, automationQuery, automationRunsQuery, automationsQuery } from "@/features/automations/queries";
import type { Proposal } from "@/features/eve/ProposalCard";
import type { BriefWaiting, TodayBrief } from "@/features/eve/today";
import type { ChatLink, ChatMessage, ChatNotice, ChatUndo } from "@eve-chat";
import type { Seed } from "./Seeded";

// ── Mail ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const CLUB_ADDRESSES = ["info@club.example.test", "hello@club.example.test", "events@club.example.test"];
const ACCOUNT = "club.owner@example.test";

const COUNTS: Record<MailView, { total: number; unread: number }> = {
  inbox: { total: 5, unread: 2 }, starred: { total: 1, unread: 0 }, sent: { total: 14, unread: 0 }, archived: { total: 38, unread: 1 },
  all: { total: 52, unread: 3 }, spam: { total: 2, unread: 2 }, trash: { total: 0, unread: 0 },
};
const NONE = Object.fromEntries(Object.keys(COUNTS).map((k) => [k, { total: 0, unread: 0 }])) as typeof COUNTS;

const row = (id: string, over: Partial<MailSummary> = {}): MailSummary => ({
  id, threadId: `t-${id}`, threadCount: 1, from: "Iris Okafor <iris@example.test>", to: "info@club.example.test", subject: "A question about the spring supper",
  at: "2026-12-14T10:05:00.000Z", unread: false, inbox: true, sent: false, starred: false, spam: false, trash: false, attachments: false, ...over,
});

export const MAIL_ROWS: MailSummary[] = [
  row("m1", { unread: true, from: "\"Lena Marsh\" <lena@example.test>", subject: "Can I bring a guest to Thursday’s supper?", at: "2026-12-15T08:42:00.000Z" }),
  row("m2", { threadCount: 3, attachments: true, starred: true, from: "Iris Okafor <iris@example.test>", subject: "Photos from the market morning", at: "2026-12-14T17:20:00.000Z" }),
  row("m3", { unread: true, from: "June Albright <june@example.test>", to: "events@club.example.test", subject: "Venue hold for January", at: "2026-12-14T09:11:00.000Z" }),
  row("m4", { from: "Priya Nair <priya@example.test>", subject: "Re: Directory listing", at: "2026-12-12T15:30:00.000Z" }),
  row("m5", { from: "Hana Sato <hana@example.test>", to: "hello@club.example.test", subject: "Thank you!", at: "2026-12-09T11:00:00.000Z" }),
];

export const mailOverview = (over: Partial<MailOverview> = {}): MailOverview => ({
  account: ACCOUNT, club: CLUB_ADDRESSES, senders: CLUB_ADDRESSES, connected: true, syncedAt: "2026-12-15T08:45:00.000Z", error: null,
  messages: MAIL_ROWS, more: false, fetching: null, counts: COUNTS, ...over,
});
export const MAIL_EMPTY = mailOverview({ messages: [], counts: NONE });
export const MAIL_FETCHING = mailOverview({ messages: MAIL_ROWS.slice(0, 2), fetching: { done: 120, total: 480 } });
export const MAIL_OFF = mailOverview({ connected: false, account: "", messages: [], counts: NONE, syncedAt: null });

/** The key MailPanel reads first: the inbox, by conversation. */
export const INBOX_KEY = mailOverviewQuery({ view: "inbox", threads: true }).queryKey;

const message = (id: string, over: Partial<MailDetail> = {}): MailDetail => ({
  ...row(id, { threadId: "t-m2" }), cc: "", replyTo: "iris@example.test", replyAllCc: [], files: [], link: "https://mail.example.test/t-m2",
  club: "info@club.example.test", replyFrom: "info@club.example.test", text: "", ...over,
});

export const MAIL_THREAD: MailThread = {
  threadId: "t-m2", subject: "Photos from the market morning", link: "https://mail.example.test/t-m2",
  messages: [
    message("m2a", { at: "2026-12-13T09:00:00.000Z", text: "Hi! I took a few photos at the market morning. Would the club like them for the newsletter?\n\nIris" }),
    message("m2b", { at: "2026-12-13T12:30:00.000Z", from: "info@club.example.test", to: "iris@example.test", sent: true, inbox: false,
      text: "We’d love them. Could you send the best three or four?" }),
    message("m2", { at: "2026-12-14T17:20:00.000Z", starred: true, attachments: true, replyAllCc: ["june@example.test"], cc: "june@example.test",
      text: "Here they are. The one by the flower stall is my favourite.\n\nIris",
      files: [{ part: "2", name: "flower-stall.jpg", size: 845_000, type: "image/jpeg" }, { part: "3", name: "bread-table.jpg", size: 612_000, type: "image/jpeg" }] }),
  ],
};
export const THREAD_KEY = mailThreadQuery("m2").queryKey;

export const mailSeeds = (overview: MailOverview = mailOverview()): Seed[] => [[INBOX_KEY, overview], [THREAD_KEY, MAIL_THREAD]];

// ── Automations ─────────────────────────────────────────────────────────────────────────────────────────────────────

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 15, 9);

export const AUTOMATIONS: AutomationSummary[] = [
  { id: "a-welcome", name: "Welcome a new member", status: "on", trigger: "member.approved", active: 12, finished: 140, emails: 431, updatedAt: NOW - 2 * DAY },
  { id: "a-supper", name: "After the supper", status: "off", trigger: "event.going", active: 0, finished: 38, emails: 76, updatedAt: NOW - 9 * DAY },
  { id: "a-hand", name: "Portrait nudge", status: "draft", trigger: "manual", active: 0, finished: 0, emails: 0, updatedAt: NOW - 3600_000 },
];

export const WELCOME_GRAPH: Graph = {
  nodes: [
    { id: "trigger", kind: "trigger", x: 80, y: 60, config: { trigger: "member.approved" } },
    { id: "email-1", kind: "email", x: 80, y: 230, config: { subject: "Welcome, {{first_name}}", body: "We’re so glad you’re here. Your account is ready: {{account_link}}" } },
    { id: "wait-1", kind: "wait", x: 80, y: 400, config: { amount: 3, unit: "days" } },
    { id: "cond-1", kind: "condition", x: 80, y: 570, config: { field: "has_photo", value: "" } },
    { id: "email-2", kind: "email", x: 380, y: 740, config: { subject: "A face for your card", body: "Add a portrait so members know you at the next supper." } },
  ],
  edges: [
    { from: "trigger", port: "next", to: "email-1" }, { from: "email-1", port: "next", to: "wait-1" },
    { from: "wait-1", port: "next", to: "cond-1" }, { from: "cond-1", port: "no", to: "email-2" },
  ],
};

export const automation = (over: Partial<Automation> = {}): Automation => ({
  ...AUTOMATIONS[0]!, graph: WELCOME_GRAPH, version: 7, problems: [], ...over,
});
/** The welcome automation as saved with a step that isn't finished: it can't be switched on. */
export const UNFINISHED = automation({
  id: "a-unfinished", status: "draft", active: 0, finished: 0, emails: 0, problems: [{ node: "email-2", message: "This email needs a subject." }],
  graph: { ...WELCOME_GRAPH, nodes: WELCOME_GRAPH.nodes.map((n) => (n.id === "email-2" && n.kind === "email" ? { ...n, config: { ...n.config, subject: "" } } : n)) },
});

const words = (id: string | null) => { const node = WELCOME_GRAPH.nodes.find((n) => n.id === id); return node ? says(node) : null; };
type Step = Omit<AutomationRun["steps"][number], "says">;
const run = (id: string, { steps, ...over }: Partial<Omit<AutomationRun, "steps">> & { steps?: Step[] }): AutomationRun => {
  const at: Step[] = steps ?? [{ node: "trigger", outcome: "started", at: NOW - DAY }, { node: "email-1", outcome: "sent", at: NOW - DAY + 60_000 }];
  const made = { id, member: "Lena Marsh", memberId: `u-${id}`, status: "waiting" as const, node: "wait-1", dueAt: NOW + 2 * DAY, startedAt: NOW - DAY, ...over };
  return { ...made, says: words(made.node), steps: at.map((s) => ({ ...s, says: words(s.node) })) };
};
export const RUNS: RunsPage = {
  total: 4,
  runs: [
    run("r1", {}),
    run("r2", { member: "Priya Nair", status: "done", node: null, dueAt: null, startedAt: NOW - 6 * DAY, steps: [
      { node: "trigger", outcome: "started", at: NOW - 6 * DAY }, { node: "email-1", outcome: "sent", at: NOW - 6 * DAY },
      { node: "wait-1", outcome: "waited", at: NOW - 3 * DAY }, { node: "cond-1", outcome: "yes", at: NOW - 3 * DAY }] }),
    run("r3", { member: "Hana Sato", status: "stopped", node: null, dueAt: null, startedAt: NOW - 4 * DAY, steps: [
      { node: "trigger", outcome: "started", at: NOW - 4 * DAY }, { node: "email-1", outcome: "skipped", at: NOW - 4 * DAY }, { node: "wait-1", outcome: "stopped", at: NOW - 2 * DAY }] }),
    run("r4", { member: "June Albright", status: "failed", node: null, dueAt: null, startedAt: NOW - 2 * DAY, steps: [
      { node: "trigger", outcome: "started", at: NOW - 2 * DAY }, { node: "email-1", outcome: "failed", at: NOW - 2 * DAY }] }),
  ],
};
export const NO_RUNS: RunsPage = { runs: [], total: 0 };
export const HOODS = { neighborhoods: [{ value: "riverside", label: "Riverside" }, { value: "old-town", label: "Old Town" }] };

export const listSeeds = (list: AutomationSummary[] = AUTOMATIONS): Seed[] => [[automationsQuery.queryKey, list]];
export const builderSeeds = (a: Automation = automation(), runs: RunsPage = RUNS): Seed[] => [
  [automationQuery(a.id).queryKey, a], [automationOptionsQuery.queryKey, HOODS], [automationRunsQuery(a.id, 1).queryKey, runs],
];

// ── Eve ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const said = (id: string, role: "user" | "assistant", content: string): ChatMessage => ({ id, role, content });

export const EVE_TALK: ChatMessage[] = [
  said("u1", "user", "What’s waiting on me today?"),
  said("e1", "assistant", "Three things:\n\n- **2 applications** to review\n- A contact message from Lena Marsh about bringing a guest\n- The January venue hold expires on Friday"),
  said("u2", "user", "Move Thursday’s supper to 7pm."),
  said("e2", "assistant", "Here’s the change. Nothing happens until you confirm it."),
];

/** The "Today" brief, as Eve's empty chat draws it: five of eight waiting, three events, two things that went wrong. All invented. */
const waits = (kind: BriefWaiting["kind"], id: string, name: string, what: string, noun: string, note: string, waited: string, page: string): BriefWaiting => ({ kind, id, name, what, noun, note, waited, page });
export const TODAY_BRIEF: TodayBrief = {
  waiting: {
    items: [
      waits("applications", "app-0001", "Priya Anand", "Application", "application", "", "3 weeks", "/admin/applications"),
      waits("inbox", "msg-0002", "Lena Marsh", "Contact message", "contact message", "", "12 days", "/admin/inbox"),
      waits("bookings", "book-0003", "Dana Whitfield", "Headshot request", "headshot request", "for Tue, Dec 29", "5 days", "/admin/bookings"),
      waits("zoom", "zoom-0004", "Mei Okafor", "Zoom host", "Zoom host request", "for January 2027", "2 days", "/admin/zoom"),
      waits("reviews", "rev-0005", "Sofia Reyes", "Member review", "member review", "", "Today", "/admin/reviews"),
    ],
    more: 3, rest: "/admin",
  },
  coming: {
    items: [
      { uid: "evt-1", title: "Thursday supper", day: "Tomorrow", time: "6:30 PM", going: 18, page: "/admin/events/evt-1" },
      { uid: "evt-2", title: "Founders’ coffee", day: "Sat, Dec 28", time: "10:00 AM", going: 0, page: "/admin/events/evt-2" },
      { uid: "evt-3", title: "Studio open house, on Luma", day: "Fri, Jan 1", time: "5:00 PM", going: null, page: "/admin/events/evt-3" },
    ],
    more: 0, rest: "/admin/events",
  },
  wrong: {
    items: [
      { text: "2 emails couldn’t be delivered in the last day", page: "/admin/activity?q=gave%20up%20sending" },
      { text: "Lena Marsh’s payment is overdue", page: "/admin/members" },
    ],
    more: 0, rest: "/admin/activity",
  },
};
/** Nothing waits, nothing is coming and nothing went wrong. */
export const TODAY_QUIET: TodayBrief = {
  waiting: { items: [], more: 0, rest: "/admin" }, coming: { items: [], more: 0, rest: "/admin/events" }, wrong: { items: [], more: 0, rest: "/admin/activity" },
};
/** The calendar couldn't be read: its part says so, and the rest stands. */
export const TODAY_CAL_DOWN: TodayBrief = {
  ...TODAY_BRIEF, coming: { items: [], more: 0, rest: "/admin/events", problem: "Events couldn’t be read just now." }, wrong: TODAY_QUIET.wrong,
};

export const PROPOSAL: Proposal = {
  id: "p1", label: "Change the start time", area: "Events", notifies: true, destructive: false, expiresAt: "2026-12-15T10:00:00.000Z",
  target: "Thursday supper", rows: [{ label: "Starts", before: "6:30 pm", after: "7:00 pm" }], emails: "18 people: everyone Going or Maybe, and everyone on its waitlist, with the new time, place or joining details", notes: [], seen: "s1",
};
/** A card with an email's whole body, read in its own box, and one with pictures and a page that has unsaved edits. */
export const EMAIL_PROPOSAL: Proposal = {
  id: "p2", label: "Send a new email from one of the club's addresses", area: "mail", notifies: true, destructive: true, expiresAt: "2026-12-15T10:00:00.000Z", target: "To: Rosa Park <rosa@example.test>",
  rows: [{ label: "From", after: "hello@example.test" }, { label: "Subject", after: "Your table on Thursday" }, { label: "Message", after: `Hi Rosa,\n\nThank you for saying yes to Thursday’s supper. Here is what to expect:\n\n${["Doors open at 6:30 pm, and we sit down at seven.", "The kitchen knows about your nut allergy.", "Bring a book you loved this year. We swap them after dessert.", "The nearest stop is Greenpoint Avenue, five minutes away."].map((line) => `– ${line}`).join("\n")}\n\nIf anything changes, just answer this email.\n\nWarmly,\nThe Women’s Collective` }],
  emails: "Rosa Park <rosa@example.test>", notes: [], seen: "s2",
};
export const PICTURE_PROPOSAL: Proposal = {
  id: "p3", label: "Change an event", area: "events", notifies: true, destructive: false, expiresAt: "2026-12-15T10:00:00.000Z", target: "Thursday supper",
  rows: [{ label: "Cover image", before: "https://club.example.test/media/event-covers/old.webp", after: "None", beforeImage: "/media/covers/supper?v=1" }], emails: "", notes: ["No guest is emailed."], seen: "s3",
};
/** A flyer's card: the picture beside the rows (a `/media/` address the workbench stands in for), then the notes the server makes. */
export const FLYER_PROPOSAL: Proposal = {
  id: "p5", label: "Make a draft event from a flyer", area: "events", notifies: true, destructive: false, expiresAt: "2026-12-15T10:00:00.000Z", target: "Event: Rooftop Supper",
  rows: [
    { label: "Title", after: "Rooftop Supper" }, { label: "Status", after: "Draft: only admins see it" }, { label: "Starts", after: "Thursday, March 5, 2099 at 7:00 PM" }, { label: "Ends", after: "9:30 PM" },
    { label: "Where", after: "The Test Loft, 12 Example St, Brooklyn" }, { label: "Cover image", after: "The flyer, as attached" },
  ],
  emails: "", seen: "s5",
  notes: ["Read the same both times: name, date, start time, end time, venue and address.", "End time comes from you, not the flyer: 9:30 PM. The flyer doesn’t print it.", "Already on the calendar that day: “Book night”. Check this isn’t the same event.", "Check the address against the flyer above.", "Saved as a draft: only admins see it until you publish it. Nobody is emailed.", "There is no Undo for this change."],
  picture: { src: "/media/event-covers/showcase-flyer.png", alt: "The event flyer you attached, 1400 by 2000 pixels" },
};
export const UNSAVED_PROPOSAL: Proposal = {
  id: "p4", label: "Change an email automation's name or steps", area: "automations", notifies: false, destructive: false, expiresAt: "2026-12-15T10:00:00.000Z", target: "Automation: Welcome",
  rows: [{ label: "Name", before: "Welcome", after: "Welcome to the club" }], emails: "", notes: [], seen: "s4", page: "/admin/automations/a1",
};
export const LINK: ChatLink = { id: "l1", label: "Create a personal review or Spotlight link", url: "https://club.example.test/review?t=7f3a" };
export const ERROR_NOTICE: ChatNotice = { text: "That change didn’t go through: the event was edited since. Ask again to see it as it is now.", error: true };
export const UNDOS: ChatUndo[] = ["Opened the supper form.", "Set Rosa’s neighborhood to Greenpoint.", "Renamed the Welcome automation.", "Closed the Join form.", "Moved Ana to Astoria."].map((text, i) => ({ id: `u${i}`, label: text, text }));
export const UNDO: ChatUndo = { id: "d1", label: "Undo", text: "Moved Thursday’s supper to 7:00 pm." };
