// Server-only: the one way the site notifies anyone (TWCN-19; docs/agents/notifications.md). Every email that tells a
// member, an applicant, a guest or an admin something goes through `notify()` (or `notifyAdmins()`, its admin form,
// and `notifyNow()`, for the two Better Auth mails that are sent at once): it reads the kind's group and her choice for
// it from the one default table (`src/features/notifications/catalogue.ts`) and `notification_prefs`, and queues the
// outbox row (`enqueueEmail`, in the caller's transaction, audit A-06) or nothing. Required groups are always sent; an
// optional one is sent to an approved member or an admin unless she turned it off, and then carries a one-click
// unsubscribe for that group alone (a body link and RFC 8058's List-Unsubscribe headers, `unsubscribe.ts`); a pending
// or declined account, or an address with no account, gets an optional kind only when it is one she asked for (an
// RSVP's mails, `guests` in the catalogue). A row that can't be stored is logged and never fails the request.
import type { Constellation } from "@/features/mail/senders";
import { DEFAULTS, bellOf, bellOnly, defaultEmail, groupOf, isAdminGroup, isNew, isRequired, summarizes, toGuests, type AdminKind, type EmailMode, type Group, type Kind } from "@/features/notifications/catalogue";
import type { DB } from "./db";
import { sendEmail, type Email, type EmailResult } from "./email";
import { constellationFor, type ReaderSees } from "./email-constellation";
import type { ArtKey } from "@/features/automations/art";
import type { ConId } from "@/features/directory/constellations";
import { may } from "./entitlements";
import { CONFIRMATION, enqueueEmail } from "./outbox";
import { pushChoice, pushOn, queuePush } from "./push";
import { unsubscribeFooter, unsubscribeHeaders } from "./unsubscribe";

/** Header-safe: no CR/LF, other control characters or Unicode line breaks can reach a subject line. */
export const oneLine = (s: string) => s.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim();

/**
 * First word of a name for "Hi …," — only when it looks like a plain name (letters and their marks / apostrophe / hyphen / period,
 * ≤ 60 chars, no URL-ish or address-ish text). Otherwise "there", so a forged name can't inject a link into the greeting.
 */
export function firstName(name: string): string {
  const word = oneLine(name).split(/\s+/).find(Boolean) ?? "";
  if (!word || word.length > 60 || /[@/\\<>]|https?:|www\./i.test(word)) return "there";
  if (!/^\p{L}[\p{L}\p{M}'’.-]*$/u.test(word)) return "there";
  return word;
}

/** Fixed footer on every confirmation: explains why they got it, and that a stranger can ignore it. */
export const confirmFooter = (form: string) =>
  `You're getting this because this address was used on our ${form}. If that wasn't you, you can ignore this email; we won't write again unless you do.\n\nThe Women's Collective\n`;

/**
 * Whether the notifications new with TWCN-19's PR 3 are sent, and the daily and weekly summaries with them: only while
 * NOTIFY_NEW is "on" in the server's environment, which waits for the owner's yes to their wording (texts.ts).
 * While it is off, a new kind sends nothing and rings no bell, and a summary choice is read as "at once".
 */
export const newNotificationsOn = (env: Record<string, string | undefined> = process.env): boolean => env.NOTIFY_NEW === "on";

/** The club inbox(es) in server env ADMIN_ALERT_TO (comma-separated; only in the server's environment, since this repository is public). */
export const clubInbox = (): string[] => (process.env.ADMIN_ALERT_TO ?? "").split(",").map((a) => a.trim()).filter(Boolean);

/**
 * Who gets the alerts by default: the club's inbox when ADMIN_ALERT_TO is set, otherwise every admin account. (What
 * `notifyAdmins` adds to it: each admin who chose her own copy of a group.)
 */
export function adminAddresses(db: DB): string[] {
  const inbox = clubInbox();
  if (inbox.length) return inbox;
  return (db.prepare(`select distinct u.email from "user" u join user_roles r on r.user_id = u.id where r.role = 'admin' order by u.email`).all() as { email: string }[]).map((a) => a.email);
}

/** Her stored choice for a group, else the default table's. */
export function emailChoice(db: DB, userId: string, group: Group, inbox = clubInbox().length > 0): EmailMode {
  const row = db.prepare("select email from notification_prefs where user_id = ? and grp = ?").get(userId, group) as { email: EmailMode | null } | undefined;
  return row?.email ?? defaultEmail(group, inbox);
}

/**
 * Stores her email choice for a group, or clears it (null: back to the default table's). A row left with no choice in
 * any column is deleted, so "no row" stays "follows the defaults". The caller checks that the choice is allowed.
 */
export function setEmailChoice(db: DB, userId: string, group: Group, email: EmailMode | null, now = Date.now()): void {
  db.prepare(`insert into notification_prefs (user_id, grp, email, updated_at) values (?, ?, ?, ?)
    on conflict (user_id, grp) do update set email = excluded.email, updated_at = excluded.updated_at`).run(userId, group, email, now);
  dropEmptyChoice(db, userId, group);
}

/** Stores her bell choice for a group, or clears it (null: back to the default table's), as setEmailChoice does. */
export function setInAppChoice(db: DB, userId: string, group: Group, inApp: boolean | null, now = Date.now()): void {
  const v = inApp === null ? null : inApp ? 1 : 0;
  db.prepare(`insert into notification_prefs (user_id, grp, in_app, updated_at) values (?, ?, ?, ?)
    on conflict (user_id, grp) do update set in_app = excluded.in_app, updated_at = excluded.updated_at`).run(userId, group, v, now);
  dropEmptyChoice(db, userId, group);
}

/** A row with no choice in any channel's column is the default: it goes. A new channel's column joins this test. */
function dropEmptyChoice(db: DB, userId: string, group: Group) {
  db.prepare("delete from notification_prefs where user_id = ? and grp = ? and email is null and in_app is null and push is null").run(userId, group);
}

/**
 * Whether a group's notifications go on her bell: always for a group that is always on for her (a required member
 * group; an admin's money or system group while no club inbox is set), else her choice, else the default table's.
 */
export function inAppChoice(db: DB, userId: string, group: Group, inbox = clubInbox().length > 0): boolean {
  if (DEFAULTS[group].required && !(isAdminGroup(group) && inbox)) return true;
  const row = db.prepare("select in_app from notification_prefs where user_id = ? and grp = ?").get(userId, group) as { in_app: number | null } | undefined;
  return row?.in_app == null ? DEFAULTS[group].inApp : row.in_app === 1;
}

/** A link a notice may carry: a path on this site (never another's, never a protocol-relative one). */
const ownPath = (link: string | undefined): link is `/${string}` => !!link && /^\/(?!\/)[^\s\\]{0,299}$/.test(link);

/**
 * Puts one notice on an account's bell, in the caller's transaction: only a kind the bell shows (`bellOf`), and only
 * while her choice for its group is on. `ref` (the notice's outbox topic, ids only) says which thing it is about: the
 * same notice about the same thing, still unread, moves to the top rather than showing twice; distinct ones (two
 * messages, two events) each have their row. `link` is the notice's own page, else its kind's. True when it rang.
 */
function ring(db: DB, userId: string, kind: Kind, now: number, inbox?: boolean, about: { link?: string; ref?: string | null } = {}): boolean {
  const bell = bellOf(kind);
  if (!bell || !inAppChoice(db, userId, groupOf(kind), inbox)) return false;
  const link = ownPath(about.link) ? about.link : bell.link;
  const ref = about.ref ?? null;
  const moved = ref === null ? { changes: 0 }
    : db.prepare("update notifications set created_at = ?, link = ? where user_id = ? and kind = ? and ref = ? and read_at is null").run(now, link, userId, kind, ref);
  if (!moved.changes) db.prepare("insert into notifications (user_id, kind, link, ref, created_at) values (?, ?, ?, ?, ?)").run(userId, kind, link, ref, now);
  return true;
}

/**
 * SQL true when the account `userColumn` (e.g. `u.id`) has not turned a group's email off, for a sweep that picks its
 * recipients in one query (the weekly email): it reads the default from the same table as `emailChoice`.
 */
export const emailOnSql = (userColumn: string, group: Group): { sql: string; params: string[] } => ({
  sql: `coalesce((select np.email from notification_prefs np where np.user_id = ${userColumn} and np.grp = ?), ?) <> 'off'`,
  params: [group, defaultEmail(group, clubInbox().length > 0)],
});

export type Notice = Email & {
  kind: Kind;
  /** Her account, when the caller knows it; otherwise an account is looked up by the address. */
  userId?: string | null;
  topic?: string;
  /** Where her bell leads for this one (a path on the site she can open, such as the event's page), else her kind's. */
  link?: `/${string}`;
  /** No email for this one (a sender's own cap, such as a lead owner's day), while her bell still rings as she chose. */
  noEmail?: true;
  /** The person the notice is about (who wrote, replied, joined), for her initials in the email's layout; never a portrait. */
  person?: string;
  /** The email layout's button label for a mail whose main link stands alone on its line (the welcome's sign-in). */
  button?: string;
  /** The constellation the notice is about, offered to the layout's banner: whether this kind wears it, and for whom, is `email-constellation.ts`'s rule. */
  constellation?: Constellation;
  /** An admin's automation email (`automation.email`): the reader's own constellation, if she has one, and the picture her step chose; they make its designed layout (email-automation-layout.ts). */
  hood?: ConId;
  art?: ArtKey;
};

type Account = { id: string; member: boolean };

/** The one account at this address (two that differ only by case make none), and whether she is in: approved, or an admin. */
function accountOf(db: DB, notice: Pick<Notice, "to" | "userId">): Account | null {
  const rows = (notice.userId
    ? db.prepare(`select u.id, p.status, exists (select 1 from user_roles r where r.user_id = u.id and r.role = 'admin') as admin
        from "user" u left join profiles p on p.id = u.id where u.id = ?`).all(notice.userId)
    : db.prepare(`select u.id, p.status, exists (select 1 from user_roles r where r.user_id = u.id and r.role = 'admin') as admin
        from "user" u left join profiles p on p.id = u.id where lower(trim(u.email)) = ? limit 2`).all(notice.to.trim().toLowerCase())) as { id: string; status: string | null; admin: number }[];
  if (rows.length !== 1) return null;
  return { id: rows[0]!.id, member: rows[0]!.status === "approved" || rows[0]!.admin === 1 };
}

/** Whose city the account at this address has: all five constellations (Business, Nonprofit, an admin: `citywideRooms`), one (her own chapter), or unknown without an account. */
function seesOf(db: DB, notice: Pick<Notice, "to" | "userId">): ReaderSees {
  const account = accountOf(db, notice);
  return !account ? "unknown" : may(db, { id: account.id, email: notice.to }, "citywideRooms") ? "all" : "one";
}

/** Stores one mail; false (and one log line, never the address) when the row can't be stored. */
function queue(db: DB, mail: Email & { topic?: string }, log: string, now?: number): boolean {
  try {
    enqueueEmail(db, { ...mail, subject: mail.subject.slice(0, 300) }, now);
    return true;
  } catch (error) {
    console.warn(`${log} not queued: ${(error as Error | null)?.name ?? "error"}`);
    return false;
  }
}

/** The mail as she gets it for an optional group: her group's one-click unsubscribe in the body and the headers. */
function withUnsubscribe(mail: Email, userId: string, group: Group): Email {
  return { ...mail, text: `${mail.text.replace(/\s+$/, "")}\n\n${unsubscribeFooter(userId, group)}`, headers: { ...mail.headers, ...unsubscribeHeaders(userId, group) } };
}

export type Decision = { send: false } | { send: true; unsubscribe: { userId: string; group: Group } | null; summary?: "daily" | "weekly" };

/**
 * What `notify` decides for a notice's email: send it plainly, with her group's unsubscribe, gather it into her daily or
 * weekly summary (her choice for its group, while the summaries are on), or not at all. A new kind while they are off,
 * and a kind for the bell only, are never emailed.
 */
export function decide(db: DB, notice: Pick<Notice, "kind" | "to" | "userId">, env: Record<string, string | undefined> = process.env): Decision {
  if ((isNew(notice.kind) && !newNotificationsOn(env)) || bellOnly(notice.kind)) return { send: false };
  if (isRequired(notice.kind)) return { send: true, unsubscribe: null };
  const group = groupOf(notice.kind);
  const account = accountOf(db, notice);
  if (account?.member) {
    const choice = emailChoice(db, account.id, group);
    if (choice === "off") return { send: false };
    const unsubscribe = { userId: account.id, group };
    return (choice === "daily" || choice === "weekly") && summarizes(notice.kind) && newNotificationsOn(env) ? { send: true, unsubscribe, summary: choice } : { send: true, unsubscribe };
  }
  return toGuests(notice.kind) ? { send: true, unsubscribe: null } : { send: false };
}

/** Where else `notify` would reach her with this notice, read only, for a confirm card: her bell, and her devices. */
export function reaches(db: DB, { kind, to, userId }: Pick<Notice, "kind" | "to" | "userId">): { bell: boolean; push: boolean } {
  const account = isNew(kind) && !newNotificationsOn() ? null : accountOf(db, { to, userId });
  const group = groupOf(kind);
  return {
    bell: !!account && !!bellOf(kind) && (account.member || isRequired(kind)) && inAppChoice(db, account.id, group),
    push: !!account?.member && !isRequired(kind) && !bellOnly(kind) && pushOn() && pushChoice(db, account.id, group)
      && db.prepare("select 1 from push_subscriptions where user_id = ?").get(account.id) !== undefined,
  };
}

/**
 * Queues one notification's email in the caller's transaction, as `decide` says: true when a row was queued, false
 * when her choice or her standing says no. A row that can't be stored throws, as `enqueueEmail` does, so the change
 * it announces rolls back with it (a decision and its email land together).
 */
export function notify(db: DB, notice: Notice, now?: number): boolean {
  const { kind, userId, link: _link, noEmail, person, button, constellation, hood, art, look: _look, ...text } = notice;
  // The banner of a mail about one constellation, for a reader who sees one (email-constellation.ts); the club's for any other.
  const wears = constellation ? constellationFor(kind, constellation, seesOf(db, notice)) : undefined;
  const mail: Email & { topic?: string } = { ...text, look: { kind, ...(person?.trim() ? { person: person.trim() } : {}), ...(button ? { button } : {}), ...(wears ? { constellation: wears } : {}), ...(kind === "automation.email" ? { automation: true as const, ...(hood ? { hood } : {}), ...(art ? { art } : {}) } : {}) } };
  if (isNew(kind) && !newNotificationsOn()) return false;
  const at = now ?? Date.now();
  // Her bell, beside her email: an account that may be told this kind (in, or a required kind), whatever her email choice.
  const account = bellOf(kind) ? accountOf(db, { to: notice.to, userId }) : null;
  if (account && (account.member || isRequired(kind))) ring(db, account.id, kind, at, undefined, { link: notice.link, ref: notice.topic });
  // Her devices, when her group's push is on; never for a receipt of something she did herself (an RSVP's confirmation),
  // nor for a bell-only kind.
  if (!isRequired(kind) && !bellOnly(kind)) queuePush(db, accountOf(db, { to: notice.to, userId }), groupOf(kind), now);
  if (noEmail) return false;
  const d = decide(db, { kind, to: notice.to, userId });
  if (!d.send) return false;
  if (d.summary && d.unsubscribe) {
    // Kept for her summary (summaries.server.ts), which sends it with the day's or the week's others and its group's unsubscribe.
    db.prepare("insert into notification_digest (user_id, grp, kind, mode, subject, body, topic, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(d.unsubscribe.userId, d.unsubscribe.group, kind, d.summary, mail.subject.slice(0, 300), mail.text, mail.topic ?? null, at);
    return true;
  }
  enqueueEmail(db, d.unsubscribe ? { ...withUnsubscribe(mail, d.unsubscribe.userId, d.unsubscribe.group), topic: mail.topic } : mail, now);
  return true;
}

/**
 * Queues a member's daily or weekly summary (summaries.server.ts), whose items each went through `decide` when they
 * were kept; with one group in it, that group's one-click unsubscribe headers. In the caller's transaction.
 */
export function notifySummary(db: DB, mail: Email & { topic: string }, unsubscribe: { userId: string; groups: Group[] }, now: number): void {
  const [only, ...more] = unsubscribe.groups;
  enqueueEmail(db, { ...mail, ...(only && !more.length ? { headers: unsubscribeHeaders(unsubscribe.userId, only) } : {}) }, now);
}

/**
 * Puts a bell-only notice (`email: false` in KINDS: a love, a payment job that gave up) on one member's bell, as
 * `notify` would: only while it may be sent, to an account that is in, and as her bell choice says. True when it rang.
 */
export function notifyBell(db: DB, notice: { kind: Kind; userId: string; ref?: string; link?: `/${string}` }, now = Date.now()): boolean {
  if (!bellOnly(notice.kind) || (isNew(notice.kind) && !newNotificationsOn())) return false;
  const account = accountOf(db, { to: "", userId: notice.userId });
  return !!account?.member && ring(db, account.id, notice.kind, now, undefined, { ref: notice.ref, link: notice.link });
}

/** A bell-only admin notice on every admin's bell, as her choice says; `ref` as for `ring`. Never throws. */
export function ringAdmins(db: DB, kind: AdminKind, now = Date.now(), ref?: string): void {
  if (!bellOnly(kind) || (isNew(kind) && !newNotificationsOn())) return;
  const inbox = clubInbox().length > 0;
  for (const a of db.prepare(`select distinct user_id as id from user_roles where role = 'admin'`).all() as { id: string }[]) {
    try {
      ring(db, a.id, kind, now, inbox, { ref });
    } catch (error) {
      console.warn(`[notify] admin bell not stored: ${(error as Error | null)?.name ?? "error"}`);
    }
  }
}

/** A required mail that cannot wait for the outbox (Better Auth's confirmation and reset links): sent now. */
export function notifyNow(notice: Email & { kind: "account.confirm_email" | "account.reset_password" }): Promise<EmailResult> {
  const { kind, ...mail } = notice;
  // Its link is a bare address; the layout's button is labelled with the mail's own subject ("Confirm your email").
  return sendEmail({ ...mail, look: { kind, button: mail.subject } });
}

/**
 * Queues an admin alert: to the club inbox (ADMIN_ALERT_TO) whatever anyone chose, and to each admin whose choice for
 * the group is on (by default only while no club inbox is set; a money or system alert then reaches every admin
 * whatever she chose). One mail per address. True when at least one was queued. Callers store first, so false is a
 * warning, not an error. A failed send shows on its outbox row and in the deep check, never here.
 */
export function notifyAdmins(db: DB, alert: Pick<Email, "subject" | "text"> & { kind: AdminKind; topic?: string; constellation?: Constellation }, now?: number): boolean {
  const group = groupOf(alert.kind);
  if (!isAdminGroup(group) || (isNew(alert.kind) && !newNotificationsOn())) return false;
  const inbox = clubInbox();
  const admins = db.prepare(`select distinct u.id, u.email from "user" u join user_roles r on r.user_id = u.id where r.role = 'admin' order by u.email`).all() as { id: string; email: string }[];
  const required = !!DEFAULTS[group].required && !inbox.length;
  const to: { address: string; userId: string | null }[] = inbox.map((address) => ({ address, userId: null }));
  const seen = new Set(inbox.map((a) => a.toLowerCase()));
  for (const a of admins) {
    if (seen.has(a.email.trim().toLowerCase())) continue;
    if (!required && emailChoice(db, a.id, group, inbox.length > 0) === "off") continue;
    seen.add(a.email.trim().toLowerCase());
    to.push({ address: a.email, userId: required ? null : a.id });
  }
  if (!bellOnly(alert.kind)) for (const a of admins) queuePush(db, { id: a.id, member: true }, group, now);
  const wears = constellationFor(alert.kind, alert.constellation);
  const mail = { subject: alert.subject, text: alert.text, look: { kind: alert.kind, ...(wears ? { constellation: wears } : {}) }, ...(alert.topic ? { topic: alert.topic } : {}) };
  // Each admin's bell, as she chose (on by default, with or without the club inbox). Never fails the alert.
  for (const a of admins) {
    try {
      ring(db, a.id, alert.kind, now ?? Date.now(), inbox.length > 0, { ref: alert.topic });
    } catch (error) {
      console.warn(`[notify] admin bell not stored: ${(error as Error | null)?.name ?? "error"}`);
    }
  }
  if (bellOnly(alert.kind)) return false;
  // Which of the recipients, never the address: the journal is not where it is kept.
  return to.map((r, i) => queue(db, r.userId ? withUnsubscribe({ to: r.address, ...mail }, r.userId, group) : { to: r.address, ...mail },
    `[notify] admin alert to recipient ${i + 1} of ${to.length}`, now)).some(Boolean);
}

/**
 * Queues one plain-text confirmation to the submitter of a public form. Never throws: the row it confirms is already
 * stored. Its topic keeps it out of the day's cap for her other mail (outbox.ts): the address was typed into a form.
 */
export function confirmSubmitter(db: DB, mail: Email & { kind: "application.received" | "confirmation.contact" | "confirmation.partnership" | "confirmation.event_proposal" | "confirmation.event_host" | "confirmation.form"; button?: string }, log: string): void {
  queue(db, { to: mail.to, subject: mail.subject, text: mail.text, look: { kind: mail.kind, ...(mail.button ? { button: mail.button } : {}) }, topic: CONFIRMATION }, `${log} confirmation`);
}
