// erasePerson (audit A-22, task M-8a): every store in the app that holds a person, seeded for her and for someone
// else, then scanned column by column. A table the schema gains must be put in one of the lists below, so a new
// store of people can't be missed.
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { erasePerson } from "./erase-person";
import { runOutbox } from "./outbox";

let starMonths = 0;
let headshots = 0;
/** Tables erasePerson empties of her: each is seeded with a row of hers below, and none is left after. */
const ERASED = [
  "user", "account", "session", "verification", "user_roles", "profiles", "calendar_feeds",
  "applications", "admin_notes", "logged_actions", "logged_action_events", "legacy_members", "spotlight_answers",
  "event_rsvps", "event_waitlist", "guest_rsvp_links", "headshot_bookings", "member_links", "member_reviews",
  "feed_posts", "feed_loves", "feed_replies", "feed_reposts", "feed_saves", "feed_reply_loves", "feed_mentions", "feed_votes", "feed_mutes", "feed_reports", "inbox_messages", "custom_form_responses", "outbox",
  "newsletter_subscribers", "lexicon_answers", "lexicon_keys", "lexicon_tabs", "billing_customers", "billing_setups",
  "subscriptions", "billing_jobs", "weekly_answers", "referrals", "coffee_requests", "you_both_summaries", "monday_highlights", "zoom_hosts", "guestbook_notes", "market_items", "portfolio_photos", "articles", "article_lifts", "star_of_the_month", "weekly_email_off", "notification_prefs", "notifications", "notification_digest", "event_reminders", "push_subscriptions", "push_outbox",
  "event_tickets", "gmail_messages",
  "guest_invitations", "profile_leads", "profile_stats_daily", "member_badges", "automation_runs", "automation_steps",
  "room_messages", "room_members", "room_presence", "follows", "draft_accounts",
];
/** Tables that may still name her after, each with its reason (src/server/erase-person.ts says the same). */
const KEPT: Record<string, string> = {
  admin_actions: "the admins' record, ids only (A-67)",
  audit_log: "the admins' record, ids only (A-67)",
  failed_attempts: "hashes, never the address, gone with their window",
};
/** Tables that hold no member: settings, content, admins' own rows. */
const NO_PERSON = [
  "catalogue_seq", "custom_form_old_slugs", "custom_forms", "event_settings", "event_spot_alerts", "events",
  "neighborhoods", "schema_migrations", "form_copy", "forms_state", "eve_proposals", "eve_sessions", "eve_usage",
  "billing_events", "billing_reminders", "weekly_questions", "guest_waiver", "stripe_refunds_seen",
  // Admin Mail's connection (the club's Gmail account) and an admin's Connect in flight: an admin is never erased.
  "gmail_state", "gmail_connects",
  // Email automations an admin drew, and their saved versions: the admins' own; a member's runs are erased.
  "automations", "automation_versions",
  // The names and times of events the club's Notion calendar shows (0089): events, not people.
  "notion_event_mirror",
];

const ROSA = "00000000-0000-4000-8000-000000000001";
const LENA = "00000000-0000-4000-8000-000000000002";
const AT = "2026-01-01T00:00:00.000Z";
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
let db: DB;

/** Every value that is hers (ids of what she made, her imported record's old id), filled in by seed(). */
type Marks = Set<string>;

const one = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T;
const run = (sql: string, ...args: (string | number | null)[]) => void db.prepare(sql).run(...args);
const marker = (marks: Marks) => (row: { id: string | number }) => (marks.add(String(row.id)), row.id);

/** What her address alone holds, with or without an account: what she sent and what was sent to her. */
function seedAddress(email: string, legacy: string): Marks {
  const marks: Marks = new Set([email, legacy]);
  const mark = marker(marks);
  // Sent signed out, under her address in another case.
  const byEmail = mark(one(`insert into applications (email, full_name) values (?, 'N') returning id`, email.toUpperCase()));
  run(`insert into admin_notes (application_id, body) values (?, 'note')`, byEmail);
  run(`insert into legacy_members (legacy_id, email, full_name) values (?, ?, 'N')`, legacy, email);
  run(`insert into spotlight_answers (legacy_id, legacy_member_id, full_name, answers) values (?, ?, 'N', '{}')`, `sa-${legacy}`, legacy);
  run(`insert into event_waitlist (event_uid, email, name) values ('uid-1', ?, 'N')`, email);
  run(`insert into guest_rsvp_links (event_uid, email, token_hash, created_at, expires_at) values ('uid-1', ?, ?, ?, ?)`, email, hash(`g-${email}`), AT, AT);
  run(`insert into inbox_messages (kind, name, email, topic, message) values ('contact', 'N', ?, 'Press', 'hello')`, email);
  const form = one<{ id: string }>(`select id from custom_forms limit 1`).id;
  run(`insert into custom_form_responses (form_id, form_version, answers, email) values (?, 1, '{}', ?)`, form, email);
  // Her address only in a later email question: the lookup email stays empty.
  mark(one(`insert into custom_form_responses (form_id, form_version, answers) values (?, 1, json_object('q1', 'hi', 'q2', ?)) returning id`, form, ` ${email.toUpperCase()}`));
  run(`insert into outbox (kind, recipient, subject, body, next_at, created_at, updated_at) values ('email', ?, 's', 'b', ?, ?, ?)`, email, AT, AT, AT);
  run(`insert into newsletter_subscribers (email, source, consent) values (?, 'website', 1)`, email);
  // Admin Mail's header cache (0066): a message she sent the club, and the club's answer to her.
  run(`insert into gmail_messages (id, thread_id, internal_date, from_addr, to_addr, unread, inbox, sent, spam, trash, attachments) values (?, 't', 1, ?, 'info@club.test', 0, 1, 0, 0, 0, 0)`, `in-${legacy}`, `N <${email.toUpperCase()}>`);
  run(`insert into gmail_messages (id, thread_id, internal_date, from_addr, to_addr, unread, inbox, sent, spam, trash, attachments) values (?, 't', 2, 'info@club.test', ?, 0, 0, 1, 0, 0, 0)`, `out-${legacy}`, email);
  // Another person whose address ends in hers is not her.
  run(`insert into gmail_messages (id, thread_id, internal_date, from_addr, to_addr, unread, inbox, sent, spam, trash, attachments) values (?, 't', 3, ?, 'info@club.test', 0, 1, 0, 0, 0, 0)`, `jo-${legacy}`, `jo${email}`);
  // A member's guest invitation to her address, and its email (SYE-70).
  const inviter = `inviter-${legacy}`;
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'I', ?, 1, ?, ?)`, inviter, `${inviter}@friends.test`, AT, AT);
  const invited = mark(one(`insert into guest_invitations (member_id, event_uid, guest_name, guest_email) values (?, 'uid-1', 'N', ?) returning id`, inviter, email));
  marks.add(`guest-invite:${invited}`);
  run(`insert into outbox (kind, recipient, subject, body, topic, next_at, created_at, updated_at) values ('email', ?, 's', 'b', ?, 4102444800000, 0, 0)`, email, `guest-invite:${invited}`);
  // The admins' notice that she accepted names her, on an address of theirs.
  marks.add(`guest-accepted:${invited}`);
  run(`insert into outbox (kind, recipient, subject, body, topic, next_at, created_at, updated_at) values ('email', ?, 's', 'b', ?, 4102444800000, 0, 0)`, `admin-g-${invited}@club.test`, `guest-accepted:${invited}`);
  return marks;
}

function seed(id: string, email: string, legacy: string): Marks {
  const marks: Marks = new Set([id, ...seedAddress(email, legacy)]);
  const mark = marker(marks);

  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, ?, ?)`, id, email, AT, AT);
  run(`insert into account (id, accountId, providerId, userId, createdAt, updatedAt) values (?, ?, 'credential', ?, ?, ?)`, `acc-${id}`, id, id, AT, AT);
  run(`insert into session (id, expiresAt, token, createdAt, updatedAt, userId) values (?, ?, ?, ?, ?, ?)`, `ses-${id}`, AT, `tok-${id}`, AT, AT, id);
  run(`insert into verification (id, identifier, value, expiresAt, createdAt, updatedAt) values (?, ?, ?, ?, ?, ?)`, `ver-${id}`, `reset-password:${id}`, id, AT, AT, AT);
  run(`insert or ignore into user_roles (user_id, role) values (?, 'member')`, id);
  run(`update profiles set status = 'approved' where id = ?`, id);
  run(`insert into calendar_feeds (user_id, token_hash) values (?, ?)`, id, hash(`feed-${id}`));

  // One from her account under an old address.
  const applied = mark(one(`insert into applications (email, full_name, user_id) values (?, 'N', ?) returning id`, `old.${email}`, id));
  const action = mark(one(`insert into logged_actions (member_id, kind, action_date) values (?, 'call', '2026-01-02') returning id`, id));
  run(`insert into logged_action_events (action_id, event, kind, action_date) values (?, 'created', 'call', '2026-01-02')`, action);

  const event = one<{ id: string }>(`select id from events limit 1`).id;
  run(`insert into event_rsvps (user_id, event_id) values (?, ?)`, id, event);
  run(`insert into headshot_bookings (user_id, preferred_date, preferred_time) values (?, '2026-02-01', 'morning')`, id);
  run(`insert into outbox (kind, recipient, subject, body, topic, next_at, created_at, updated_at) values ('email', ?, 's', 'b', ?, 4102444800000, 0, 0)`, `admin-h-${id}@club.test`, `headshot-alert:${id}`);
  const link = mark(one(`insert into member_links (member_id, purpose, token_hash, expires_at) values (?, 'review', ?, ?) returning id`, id, hash(`l-${id}`), AT));
  run(`insert into member_reviews (link_id, member_id, answers) values (?, ?, '{}')`, link, id);
  const post = mark(one(`insert into feed_posts (id, author_id, kind, body) values (?, ?, 'update', 'hello') returning id`, `post-${id}`, id));
  run(`insert into feed_loves (post_id, member_id) values (?, ?)`, post, id);
  run(`insert into feed_replies (id, post_id, author_id, body) values (?, ?, ?, 'hi')`, `reply-${id}`, post, id);
  for (const t of ["feed_reposts", "feed_saves"]) run(`insert into ${t} (post_id, member_id) values (?, ?)`, post, id);
  run(`insert into feed_reply_loves (reply_id, member_id) values (?, ?)`, `reply-${id}`, id);
  run(`insert into feed_mentions (post_id, member_id, name) values (?, ?, 'N')`, post, id);
  run(`insert into feed_votes (post_id, member_id, choice) values (?, ?, 0)`, post, id);
  run(`insert into feed_reports (post_id, member_id, reason) values (?, ?, 'other')`, post, id);
  run(`insert into feed_mutes (member_id, muted_id) values (?, ?)`, id, `inviter-${legacy}`);
  run(`insert into admin_actions (action, member_id) values ('approved', ?)`, id);
  run(`insert into lexicon_answers (user_id, prompt, value) values (?, 'book', '{"kind":"title","title":"Middlemarch"}')`, id);
  run(`insert into lexicon_keys (user_id, prompt, key, shown) values (?, 'book', 'title:middlemarch', 'Middlemarch')`, id);
  run(`insert into lexicon_tabs (user_id, tab, visibility) values (?, 'story', 'hidden')`, id);
  run(`insert into room_messages (constellation, channel, author_id, body) values ('wq', 'general', ?, 'hi')`, id);
  run(`insert into room_members (constellation, channel, user_id) values ('wq', 'moms', ?)`, id);
  run(`insert into room_presence (user_id, constellation, seen_at) values (?, 'wq', 0)`, id);
  // A note left on her page, and one she left on another member's: either account's deletion takes the note.
  const pen = `pen-${id}`;
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'P', ?, 1, ?, ?)`, pen, `${pen}@x.test`, AT, AT);
  run(`insert into guestbook_notes (owner_id, writer_id, body) values (?, ?, 'Lovely to meet you')`, id, pen);
  run(`insert into guestbook_notes (owner_id, writer_id, body) values (?, ?, 'Thank you for the intro')`, pen, id);
  for (const [owner, sender] of [[id, pen], [pen, id]]) {
    const lead = one<{ id: number }>("insert into profile_leads (owner_id, sender_id, sender_name, message, created_at) values (?, ?, 'P', 'Can we work together?', 0) returning id", owner, sender).id;
    run(`insert into outbox (kind, recipient, subject, body, topic, next_at, created_at, updated_at) values ('email', ?, 's', 'b', ?, 0, 0, 0)`, `${pen}@x.test`, `lead:${lead}`);
  }
  run("insert into profile_stats_daily (owner_id, day, views, leads) values (?, '2026-12-01', 3, 1)", id);
  for (const friend of [`friend-1-${id}`, `friend-2-${id}`]) {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'F', ?, 1, ?, ?)`, friend, `${friend}@friends.test`, AT, AT);
  }
  run(`insert into referrals (introducer_id, member_a_id, member_b_id) values (?, ?, ?)`, id, `friend-1-${id}`, `friend-2-${id}`);
  run(`insert into referrals (introducer_id, member_a_id, member_b_id) values (?, ?, ?)`, `friend-1-${id}`, id, `friend-2-${id}`);
  run(`insert into coffee_requests (requester_id, member_id) values (?, ?)`, id, `friend-1-${id}`);
  run(`insert into coffee_requests (requester_id, member_id) values (?, ?)`, `friend-2-${id}`, id);
  // Following (0087): one she made and one made of her, both gone with her account (cascade).
  run("insert into draft_accounts (user_id) values (?)", id);
  run(`insert into follows (follower_id, followed_id) values (?, ?)`, id, `friend-1-${id}`);
  run(`insert into follows (follower_id, followed_id) values (?, ?)`, `friend-2-${id}`, id);
  run(`insert into you_both_summaries (reader_id, owner_id, facts_hash, summary) values (?, ?, ?, 'You both love tea.')`, id, `friend-1-${id}`, "a".repeat(64));
  run(`insert into you_both_summaries (reader_id, owner_id, facts_hash, summary) values (?, ?, ?, 'You both love tea.')`, `friend-2-${id}`, id, "b".repeat(64));
  run(`insert into monday_highlights (week, member_id) select printf('2026-12-%02d', count(*) + 1), ? from monday_highlights`, id);
  run(`insert into zoom_hosts (id, user_id, month, topic, created_at) values (?, ?, '2027-03', 'Pricing', 0)`, mark({ id: `zoom-${id}` }), id);
  run(`insert into market_items (user_id, kind, title) values (?, 'give', 'Monstera cutting')`, id);
  run("insert into portfolio_photos (user_id, path, alt) values (?, ?, 'A kitchen')", id, `${id}/portfolio-1.png`);
  // A guest she invited, and the invitation's email to the friend's address, which names her (SYE-70).
  const sent = mark(one(`insert into guest_invitations (member_id, event_uid, guest_name, guest_email) values (?, 'uid-1', 'F', ?) returning id`, id, `friend-1-${id}@friends.test`));
  marks.add(`guest-invite:${sent}`);
  run(`insert into outbox (kind, recipient, subject, body, topic, next_at, created_at, updated_at) values ('email', ?, 's', 'b', ?, 4102444800000, 0, 0)`, `friend-1-${id}@friends.test`, `guest-invite:${sent}`);
  // Billing (membership payments): her account and application leave these rows; what stays is Stripe's ids alone.
  const customer = one<{ id: number }>(`insert into billing_customers (application_id, user_id, stripe_customer_id, created_at) values (?, ?, ?, 0) returning id`, applied, id, `cus_${id}`).id;
  run(`insert into billing_setups (application_id, billing_customer_id, plan, created_at) values (?, ?, 'member_yearly', 0)`, applied, customer);
  const job = one<{ id: number }>(`insert into billing_jobs (kind, user_id, payload, idempotency_key, next_at, created_at, updated_at) values ('cancel_now', ?, '{}', ?, 0, 0, 0) returning id`, id, `cancel:${hash(id).slice(0, 12)}`).id;
  run(`insert into subscriptions (user_id, job_id, stripe_subscription_id, stripe_customer_id, plan, status, created_at, updated_at) values (?, ?, ?, ?, 'member_yearly', 'active', 0, 0)`, id, job, `sub_${id}`, `cus_${id}`);
  run(`insert into weekly_questions (week, question) values ('2026-12-07', 'Best bagel?') on conflict do nothing`);
  run(`insert into weekly_answers (week, user_id, answer) values ('2026-12-07', ?, 'Sesame')`, id);
  run(`insert into weekly_email_off (user_id) values (?)`, id);
  run(`insert into notification_prefs (user_id, grp, email, updated_at) values (?, 'messages', 'off', 1)`, id);
  run(`insert into notifications (user_id, kind, link, created_at) values (?, 'message.coffee', '/account', 1)`, id);
  run(`insert into notification_digest (user_id, grp, kind, mode, subject, body, created_at) values (?, 'replies', 'feed.reply', 'daily', 's', 'b', 1)`, id);
  run(`insert into event_reminders (event_uid, user_id, sent_at) values ('ev', ?, 1)`, id);
  // Browser push (TWCN-19): a device of hers and a push waiting for it, gone with her account. The id is one no other seed uses.
  const device = mark(one<{ id: number }>(`insert into push_subscriptions (id, user_id, endpoint, p256dh, auth, label, created_at)
    values ((select coalesce(max(id), 90000) + 1 from push_subscriptions), ?, ?, ?, ?, 'Safari on iPhone', 1) returning id`, id, `https://web.push.apple.com/${hash(id)}`, "B".repeat(87), "A".repeat(22)));
  run(`insert into push_outbox (subscription_id, user_id, grp, created_at, next_at) values (?, ?, 'messages', 1, 1)`, device, id);
  // Tickets (SYE-79): one bought signed in, one bought as a visitor with her address; both stay as amounts, naming no one.
  run(`insert into event_tickets (id, event_uid, user_id, email, name, kind, cents, status, created_at, expires_at) values (?, 'ev', ?, ?, ?, 'member', 3000, 'seated', 0, 0)`, `ticket-a-${id}`, id, email, `Ticket holder ${id}`);
  run(`insert into event_tickets (id, event_uid, email, name, kind, cents, status, created_at, expires_at) values (?, 'ev2', ?, ?, 'guest', 4500, 'seated', 0, 0)`, `ticket-b-${id}`, email, `Ticket holder ${id}`);
  // A headshot payment (SYE-86): her request's details sit in `context`, here with her address in the notes.
  run(`insert into event_tickets (id, purpose, subject, context, event_uid, user_id, email, name, kind, cents, status, created_at, expires_at) values (?, 'headshot', ?, json_object('preferred_date', '2026-12-01', 'preferred_time', 'Morning', 'notes', ?), ?, ?, ?, ?, 'member', 2000, 'seated', 0, 0)`, `headshot-payment-${headshots}`, id, `Call ${email}`, `headshot:headshot-payment-${headshots++}`, id, email, `Headshot sitter ${id}`);
  marks.add(`Ticket holder ${id}`);
  const article = mark(one(`insert into articles (id, author_id, slug, title, body) values (?, ?, ?, 'Hers', 'Words') returning id`, `article-${id}`, id, `hers-${id}`));
  run(`insert into feed_posts (id, author_id, kind, body, article_id) values (?, ?, 'update', 'Hers', ?)`, `apost-${id}`, id, article);
  run(`insert into article_lifts (member_id, month) values (?, '2026-12')`, id);
  run(`insert into star_of_the_month (month, user_id) values (?, ?)`, `2026-${String(++starMonths).padStart(2, "0")}`, id);
  run(`insert into member_badges (user_id, badge) values (?, 'host')`, id);
  // Email automations (0077): her run of an admin's automation and its history, gone with her account (cascade).
  run(`insert into automations (id, name, graph, created_at, updated_at) values ('auto-1', 'Welcome', '{"nodes":[],"edges":[]}', 0, 0) on conflict do nothing`);
  run(`insert into automation_versions (automation_id, version, graph, created_at) values ('auto-1', 1, '{"nodes":[],"edges":[]}', 0) on conflict do nothing`);
  const automationRun = mark(one(`insert into automation_runs (id, automation_id, version, user_id, trigger_kind, subject_ref, node_id, status, due_at, started_at, updated_at) values (?, 'auto-1', 1, ?, 'member.approved', 'approved', 't', 'waiting', 0, 0, 0) returning id`, `run-${id}`, id));
  run(`insert into automation_steps (run_id, node_id, outcome, at) values (?, 't', 'started', 0)`, automationRun);
  // And a run for mail she wrote to the club (0083): by her address, with no account on it.
  const mailRun = mark(one(`insert into automation_runs (id, automation_id, version, trigger_kind, subject_ref, email, thread_id, mail_id, node_id, status, due_at, started_at, updated_at) values (?, 'auto-1', 1, 'email.received', ?, ?, 't1', 'm1', 't', 'waiting', 0, 0, 0) returning id`, `mail-run-${id}`, `mail-${id}`, email.trim().toLowerCase()));
  run(`insert into automation_steps (run_id, node_id, outcome, at) values (?, 't', 'started', 0)`, mailRun);
  return marks;
}

const tables = () => (db.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'").all() as { name: string }[]).map((t) => t.name);
const columns = (table: string) => (db.prepare(`select name from pragma_table_info(?)`).all(table) as { name: string }[]).map((c) => c.name);

/** The tables holding a value of hers in any column (compared trimmed and in lower case), with the row count. */
function holding(marks: Marks): Record<string, number> {
  const found: Record<string, number> = {};
  const values = JSON.stringify([...marks].map((m) => m.trim().toLowerCase()));
  for (const table of tables()) {
    const where = columns(table).map((c) => `lower(trim(cast("${c}" as text))) in (select value from json_each(:values))`).join(" or ");
    const { n } = db.prepare(`select count(*) as n from "${table}" where ${where}`).get({ values }) as { n: number };
    if (n) found[table] = n;
  }
  return found;
}

/** The outbox's queued Beehiiv deletion done (M-8b): until then her claim and that row hold her address. */
const finish = () => runOutbox(db, { send: async () => ({ sent: true }), subscribe: async () => ({ sent: true }), unsubscribe: async () => ({ sent: true }), production: true });

beforeEach(() => {
  db = openDb(":memory:");
  db.prepare(`insert into events (title, location, neighborhood, starts_at) values ('E', 'L', (select name from neighborhoods limit 1), ?)`).run(AT);
  db.prepare(`insert into custom_forms (id, slug, name, questions) values ('form0001', 'salon', 'F', '[]')`).run();
});

describe("erasePerson", () => {
  it("every table is listed as erased, kept or holding no member", () => {
    const listed = new Set([...ERASED, ...Object.keys(KEPT), ...NO_PERSON]);
    expect(tables().filter((t) => !listed.has(t)).sort()).toEqual([]);
    expect([...listed].filter((t) => !tables().includes(t)).sort()).toEqual([]);
  });

  it("leaves her in no table but the kept ones once Beehiiv has deleted her, and leaves everyone else as she was", async () => {
    const rosa = seed(ROSA, "rosa@x.test", "old-rosa");
    const lena = seed(LENA, "lena@x.test", "old-lena");
    const before = holding(rosa);
    // The seed reaches every erased table, so the scan below proves something for each.
    expect(ERASED.filter((t) => !before[t]).sort()).toEqual([]);
    const others = holding(lena);

    erasePerson(db, { userId: ROSA, email: " Rosa@X.test " });
    // Until Beehiiv answers, the queued deletion is all that holds her address.
    expect(Object.keys(holding(rosa)).filter((t) => !(t in KEPT)).sort()).toEqual(["outbox"]);
    const lenaMail = () => db.prepare("select * from outbox where recipient = 'lena@x.test' order by id").all();
    const lenaBefore = lenaMail();
    await finish();
    expect(lenaMail()).toEqual(lenaBefore);

    const after = holding(rosa);
    expect(Object.keys(after).filter((t) => !(t in KEPT)).sort()).toEqual([]);
    expect(holding(lena)).toEqual(others);
    expect(db.prepare("pragma foreign_key_check").all()).toEqual([]);
  });

  it("by address alone, with no account, erases what her address holds and leaves every account alone", async () => {
    const lena = seed(LENA, "lena@x.test", "old-lena");
    const others = holding(lena);
    const rosa = seedAddress("rosa@x.test", "old-rosa");
    expect(Object.keys(holding(rosa)).sort()).toEqual([
      "admin_notes", "applications", "custom_form_responses", "event_waitlist", "gmail_messages", "guest_invitations", "guest_rsvp_links", "inbox_messages",
      "legacy_members", "newsletter_subscribers", "outbox", "spotlight_answers",
    ]);
    erasePerson(db, { userId: null, email: "Rosa@x.test" });
    await finish();
    expect(holding(rosa)).toEqual({});
    // Admin Mail's cache: both of hers gone, a "jorosa@" address left.
    expect(db.prepare("select id from gmail_messages where id like '%-old-rosa' order by id").all().map((r) => ({ ...r }))).toEqual([{ id: "jo-old-rosa" }]);
    expect(holding(lena)).toEqual(others);
  });

  it("drops her newsletter claim at once, with an opt-in queued or in flight, and queues the deletion at Beehiiv (M-8b)", () => {
    const queued = (email: string, status: string) => {
      run(`insert into newsletter_subscribers (email, source, consent) values (?, 'website', 1)`, email);
      run(`insert into outbox (kind, recipient, subject, body, status, next_at, claimed_at, created_at, updated_at)
        values ('newsletter', ?, 's', '{}', ?, 0, ?, 0, 0)`, email, status, status === "posting" ? 0 : null);
    };
    queued("rosa@x.test", "queued");
    queued("lena@x.test", "posting");
    erasePerson(db, { userId: null, email: "rosa@x.test" });
    erasePerson(db, { userId: null, email: "lena@x.test" });
    expect(db.prepare("select email from newsletter_subscribers").all()).toEqual([]);
    expect(db.prepare("select kind, recipient from outbox order by recipient").all().map((r) => ({ ...r }))).toEqual([
      { kind: "unsubscribe", recipient: "lena@x.test" }, { kind: "unsubscribe", recipient: "rosa@x.test" },
    ]);
  });

  it("drops her decision emails and admin application alerts (pending or sent), and leaves another applicant's (M-7b)", () => {
    const mail = (to: string, topic: string, status = "pending") =>
      run(`insert into outbox (kind, recipient, subject, body, topic, status, next_at, created_at, updated_at) values ('email', ?, 's', 'b', ?, ?, 0, 0, 0)`, to, topic, status);
    for (const [id, email] of [[ROSA, "rosa@x.test"], [LENA, "lena@x.test"]]) {
      run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, ?, ?)`, id, email, AT, AT);
    }
    const rosas = one<{ id: string }>(`insert into applications (email, full_name, user_id) values ('rosa.work@x.test', 'N', ?) returning id`, ROSA).id;
    const lenas = one<{ id: string }>(`insert into applications (email, full_name, user_id) values ('lena.work@x.test', 'N', ?) returning id`, LENA).id;
    mail("rosa.work@x.test", `welcome:${rosas}`);
    mail("rosa.work@x.test", `decline:application:${rosas}`);
    mail("admin1@x.test", `application-alert:${rosas}`, "pending");
    mail("admin2@x.test", `application-alert:${rosas}`, "sent");
    mail("rosa.work@x.test", `decline:member:${ROSA}`);
    mail("lena.work@x.test", `welcome:${lenas}`);
    mail("admin1@x.test", `application-alert:${lenas}`, "sent");
    mail("lena.work@x.test", `decline:member:${LENA}`);
    erasePerson(db, { userId: ROSA, email: "rosa@x.test" });
    expect(db.prepare("select topic from outbox order by topic").all().map((r) => ({ ...r })))
      .toEqual([{ topic: `application-alert:${lenas}` }, { topic: `decline:member:${LENA}` }, { topic: `welcome:${lenas}` }]);
  });

  it("drops the admins' alerts about what she sent, and others' bell notices about her, and no one else's", () => {
    for (const [id, email] of [[ROSA, "rosa@x.test"], [LENA, "lena@x.test"], ["mia-id", "mia@x.test"]]) {
      run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, ?, ?)`, id!, email!, AT, AT);
    }
    const kept: string[] = [];
    for (const [id, email] of [[ROSA, "rosa@x.test"], [LENA, "lena@x.test"]] as const) {
      const message = one<{ id: string }>("insert into inbox_messages (kind, name, email, topic, message) values ('contact', 'N', ?, 'Other', 'Hi') returning id", email).id;
      const links = ["review", "spotlight"].map((purpose) => one<{ id: string }>("insert into member_links (member_id, purpose, token_hash, expires_at) values (?, ?, ?, ?) returning id", id, purpose, hash(`${id}-${purpose}`), AT).id);
      const review = one<{ id: string }>("insert into member_reviews (link_id, member_id, answers) values (?, ?, '{}') returning id", links[0]!, id).id;
      const spotlight = one<{ id: string }>("insert into spotlight_answers (link_id, member_id, full_name, answers) values (?, ?, 'N', '{}') returning id", links[1]!, id).id;
      for (const topic of [`inbox-alert:${message}`, `review-alert:${review}`, `spotlight-alert:${spotlight}`]) {
        run(`insert into outbox (kind, recipient, subject, body, topic, status, next_at, created_at, updated_at) values ('email', 'admin@x.test', 's', 'b', ?, 'sent', 0, 0, 0)`, topic);
        if (id === LENA) kept.push(topic);
      }
      const lead = one<{ id: number }>("insert into profile_leads (owner_id, sender_id, sender_name, message, created_at) values ('mia-id', ?, 'P', 'Hello', 0) returning id", id).id;
      for (const ref of [`guestbook:mia-id:${id}`, `feed-reply:p1:${id}`, `lead:${lead}`]) {
        run("insert into notifications (user_id, kind, link, ref, created_at) values ('mia-id', 'message.lead', '/account', ?, 1)", ref);
        if (id === LENA) kept.push(ref);
      }
    }
    erasePerson(db, { userId: ROSA, email: "rosa@x.test" });
    expect((db.prepare("select topic from outbox where recipient = 'admin@x.test' union all select ref from notifications").all() as { topic: string }[]).map((r) => r.topic).sort()).toEqual(kept.sort());
  });

  it("drops the introduction mail of every introduction she is in, and no other (SYE-59)", () => {
    const people = [ROSA, LENA, "mia-id", "zoe-id"];
    for (const id of people) {
      run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, ?, ?)`, id, `${id}@x.test`, AT, AT);
    }
    const intro = (by: string, a: string, b: string) => {
      const r = one<{ id: number }>(`insert into referrals (introducer_id, member_a_id, member_b_id) values (?, ?, ?) returning id`, by, a, b).id;
      for (const to of [a, b]) {
        run(`insert into outbox (kind, recipient, subject, body, topic, next_at, created_at, updated_at) values ('email', ?, 's', 'b', ?, 0, 0, 0)`, `${to}@x.test`, `introduction:${r}`);
      }
      return r;
    };
    intro(ROSA, LENA, "mia-id");
    intro("mia-id", ROSA, "zoe-id");
    const kept = intro(LENA, "mia-id", "zoe-id");
    erasePerson(db, { userId: ROSA, email: `${ROSA}@x.test` });
    expect(db.prepare("select topic from outbox order by recipient").all().map((r) => ({ ...r })))
      .toEqual([{ topic: `introduction:${kept}` }, { topic: `introduction:${kept}` }]);
  });

  it("drops the mail of every coffee request she asked or was asked, and no other (SYE-84)", () => {
    for (const id of [ROSA, LENA, "mia-id"]) {
      run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, ?, ?)`, id, `${id}@x.test`, AT, AT);
    }
    const ask = (by: string, to: string) => {
      const r = one<{ id: number }>(`insert into coffee_requests (requester_id, member_id) values (?, ?) returning id`, by, to).id;
      run(`insert into outbox (kind, recipient, subject, body, topic, next_at, created_at, updated_at) values ('email', ?, 's', 'b', ?, 0, 0, 0)`, `${to}@x.test`, `coffee:${r}`);
      return r;
    };
    ask(ROSA, LENA);
    ask("mia-id", ROSA);
    const kept = ask(LENA, "mia-id");
    erasePerson(db, { userId: ROSA, email: `${ROSA}@x.test` });
    expect(db.prepare("select topic from outbox").all().map((r) => ({ ...r }))).toEqual([{ topic: `coffee:${kept}` }]);
  });

  it("erasing an address with no account leaves other members' replies and Guestbook news alone", () => {
    for (const id of [LENA, "mia-id"]) {
      run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, ?, ?)`, id, `${id}@x.test`, AT, AT);
    }
    const topics = [`feed-reply:7:${LENA}`, `guestbook:${LENA}:mia-id`];
    for (const topic of topics) {
      run(`insert into outbox (kind, recipient, subject, body, topic, next_at, created_at, updated_at) values ('email', 'mia-id@x.test', 's', 'b', ?, 0, 0, 0)`, topic);
    }
    erasePerson(db, { userId: null, email: "rosa@x.test" });
    expect(db.prepare("select topic from outbox order by topic").all().map((r) => r.topic)).toEqual(topics);
    erasePerson(db, { userId: LENA, email: `${LENA}@x.test` });
    expect(db.prepare("select topic from outbox").all()).toEqual([]);
  });

  it("leaves another respondent's form answer that mentions her address", () => {
    seedAddress("rosa@x.test", "old-rosa");
    run(`insert into custom_form_responses (form_id, form_version, answers, email) values ('form0001', 1, json_object('referral', 'rosa@x.test'), 'lena@x.test')`);
    erasePerson(db, { userId: null, email: "rosa@x.test" });
    expect(db.prepare("select email from custom_form_responses").all().map((r) => ({ ...r }))).toEqual([{ email: "lena@x.test" }]);
  });

  it("never erases an admin, by id or by address, and changes nothing when it refuses", () => {
    const rosa = seed(ROSA, "rosa@x.test", "old-rosa");
    run("insert into user_roles (user_id, role) values (?, 'admin')", ROSA);
    const before = holding(rosa);
    expect(() => erasePerson(db, { userId: ROSA, email: "rosa@x.test" })).toThrow(/admin/);
    expect(() => erasePerson(db, { userId: null, email: "rosa@x.test" })).toThrow(/admin/);
    expect(holding(rosa)).toEqual(before);
  });

  it("by address alone, an account with her address is hers and goes too", async () => {
    const rosa = seed(ROSA, "rosa@x.test", "old-rosa");
    seed(LENA, "lena@x.test", "old-lena");
    erasePerson(db, { userId: null, email: "rosa@x.test" });
    await finish();
    expect(Object.keys(holding(rosa)).filter((t) => !(t in KEPT))).toEqual([]);
  });

  it("is one transaction: a failure part way leaves everything where it was", () => {
    const rosa = seed(ROSA, "rosa@x.test", "old-rosa");
    const before = holding(rosa);
    db.exec(`create trigger refuse before delete on "user" begin select raise(abort, 'refused'); end`);
    expect(() => erasePerson(db, { userId: ROSA, email: "rosa@x.test" })).toThrow(/refused/);
    expect(holding(rosa)).toEqual(before);
  });
});
