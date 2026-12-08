-- Admin Mail on Nataša's Gmail (task TWCN-17, docs/superpowers/specs/2026-12-08-gmail-admin-mail-design.md §4).
-- Gmail stays the mailbox and the source of truth; the site keeps only what a list needs, for club mail only (a club
-- address in From, To, Cc or a forwarding header): never a body, a snippet or an attachment. Every row goes when the
-- connection is dropped or the settings are removed, and account deletion removes the rows that carry her address.

-- The one connection: the Gmail account it is, its refresh token encrypted with GMAIL_TOKEN_KEY (AES-256-GCM, the key
-- only in the server's settings), where the sync stands, and the last run's outcome as a fixed code.
create table gmail_state (
  id integer primary key check (id = 1),
  account text not null check (length(account) between 3 and 254),
  token text not null check (length(token) between 20 and 4000),
  connected_by text,
  connected_at text not null,
  history_id text check (history_id is null or history_id glob '[0-9]*'),
  synced_at text,
  sync_error text check (sync_error is null or sync_error in ('unavailable', 'refused', 'disconnected')),
  alerted integer not null default 0 check (alerted in (0, 1)),
  -- The club addresses the cached headers were admitted under (CLUB_ADDRESSES, sorted, comma-joined): when the setting
  -- changes, the cache is dropped and built again, so mail admitted only under a removed address is gone.
  club text check (club is null or length(club) between 3 and 4000)
);

-- A Connect in flight: a one-time state bound to the admin who started it, its PKCE verifier, ten minutes.
create table gmail_connects (
  state text primary key check (length(state) between 32 and 128),
  user_id text not null,
  verifier text not null check (length(verifier) between 43 and 128),
  created_at integer not null
);

-- Club mail's headers, as Gmail holds them (capped), and its labels as flags.
create table gmail_messages (
  id text primary key check (length(id) between 1 and 64),
  thread_id text not null check (length(thread_id) between 1 and 64),
  internal_date integer not null,
  from_addr text not null default '' check (length(from_addr) <= 1000),
  to_addr text not null default '' check (length(to_addr) <= 4000),
  cc_addr text not null default '' check (length(cc_addr) <= 4000),
  reply_to text not null default '' check (length(reply_to) <= 1000),
  subject text not null default '' check (length(subject) <= 500),
  message_id text not null default '' check (length(message_id) <= 998),
  refs text not null default '' check (length(refs) <= 2000),
  unread integer not null check (unread in (0, 1)),
  inbox integer not null check (inbox in (0, 1)),
  sent integer not null check (sent in (0, 1)),
  spam integer not null check (spam in (0, 1)),
  trash integer not null check (trash in (0, 1)),
  attachments integer not null check (attachments in (0, 1))
);
create index gmail_messages_date on gmail_messages (internal_date desc, id desc);
