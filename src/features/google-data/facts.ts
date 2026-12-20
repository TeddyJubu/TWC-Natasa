// What /google-data states about admin Mail's use of Google data (owner's decision, 2026-12-08: a narrow page for the
// Google consent screen's privacy-policy URL). Every number and name here is tied to the code that makes it true by
// facts.test.ts, so the page fails the suite when the code moves.

/** The one OAuth scope Connect Gmail asks for (src/server/gmail.ts GMAIL_SCOPE). */
export const GOOGLE_SCOPE = "https://www.googleapis.com/auth/gmail.modify";
/** Google's own description of that scope (developers.google.com/workspace/gmail/api/auth/scopes). */
export const GOOGLE_SCOPE_WORDS = "Read, compose, and send emails from your Gmail account. This scope does not allow immediate, permanent deletion of threads and messages, bypassing the trash.";
/** The first copy on connecting (src/features/mail/sync.server.ts BACKFILL, BACKFILL_MAX). */
export const BACKFILL_DAYS = 180;
export const BACKFILL_MAX = 2000;
/** How often the copy is brought in step with Gmail (sync.server.ts TICK_MS), in the page's words. */
export const SYNC_EVERY = "about once a minute";
/** How long the server keeps its nightly database backups (deploy/twc-natasa/twc-natasa-backup). */
export const BACKUP_DAYS = 30;

/** Each column the site keeps per club message (gmail_messages, migrations 0066 and 0073), in the page's words. */
export const STORED_MESSAGE: Record<string, string> = {
  id: "Gmail’s message id",
  thread_id: "Gmail’s conversation id",
  internal_date: "the date",
  from_addr: "the sender (From)",
  to_addr: "the recipients (To)",
  cc_addr: "the copied recipients (Cc)",
  reply_to: "the Reply-To address",
  subject: "the subject",
  message_id: "the Message-ID header",
  refs: "the References header (so a reply stays in its conversation)",
  unread: "whether it is unread",
  inbox: "whether it is in the inbox",
  sent: "whether it is sent mail",
  spam: "whether it is in spam",
  trash: "whether it is in the trash",
  attachments: "whether it has attachments (yes or no, never the files)",
  starred: "whether it is starred",
  automated: "whether a machine sent it (an auto-reply, a newsletter or other list mail), read from its headers, so no automation answers it",
};

/** Each column the site keeps about the connection itself (gmail_state, migration 0066), in the page's words. */
export const STORED_CONNECTION: Record<string, string> = {
  id: "a fixed row number (there is only one connection)",
  account: "the connected Gmail address",
  token: "Google’s refresh token, encrypted (AES-256-GCM) with a key kept only in the server’s settings",
  connected_by: "which admin connected it",
  connected_at: "when",
  history_id: "Gmail’s history position, to fetch only what changed",
  synced_at: "when it last synced",
  sync_error: "the last sync’s outcome, as a fixed code",
  alerted: "whether the admins were told it disconnected",
  club: "the club addresses its copy was made for",
};

export const CONTACT = "info@thewomenscollective.club";
export const USER_DATA_POLICY = "https://developers.google.com/terms/api-services-user-data-policy";
