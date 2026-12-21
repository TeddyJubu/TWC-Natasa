-- migrate: foreign_keys off
-- Donations (owner's request, 2026-12-21; docs/agents/payments.md): a third one-off payment purpose beside a ticket and a
-- headshot, so `event_tickets`' `purpose` check also allows 'donation' (a member's gift: `subject` her account's id,
-- `event_uid` `donation:<its id>`, as a headshot's is `headshot:<id>`). Widening a check needs a rebuild: every row and
-- every column is kept as it is, and the four indexes are made again. `headshot_bookings.payment_id` names this table,
-- not its old copy, so it keeps pointing here; `foreign_key_check` runs before the migration commits.
create table event_tickets_new (
  id text primary key check (length(id) between 16 and 64),
  event_uid text not null check (length(event_uid) between 1 and 64),
  user_id text references "user"(id) on delete set null,
  email text check (email is null or length(email) between 3 and 254),
  name text check (name is null or length(name) between 1 and 200),
  kind text not null check (kind in ('member', 'guest')),
  cents integer not null check (cents between 50 and 100000),
  currency text not null default 'usd' check (currency = 'usd'),
  checkout_session_id text unique,
  checkout_url text,
  payment_intent_id text unique,
  status text not null check (status in ('open', 'expired', 'paid', 'seated', 'refunding', 'refunded', 'refund_failed')),
  tries integer not null default 0 check (tries >= 0),
  next_at integer,
  lease_until integer,
  last_error text,
  refund_reason text check (refund_reason is null or refund_reason in ('event_cancelled', 'event_full', 'seat_failed', 'duplicate', 'admin', 'dashboard')),
  created_at integer not null,
  expires_at integer not null,
  paid_at integer,
  seated_at integer,
  refunded_at integer,
  refund_id text,
  refund_asked_at integer,
  refunded_cents integer not null default 0 check (refunded_cents >= 0),
  purpose text not null default 'ticket' check (purpose in ('ticket', 'headshot', 'donation')),
  subject text check (subject is null or length(subject) between 1 and 64),
  context text check (context is null or (json_valid(context) and length(context) <= 2000))
);
insert into event_tickets_new (id, event_uid, user_id, email, name, kind, cents, currency, checkout_session_id, checkout_url, payment_intent_id, status,
    tries, next_at, lease_until, last_error, refund_reason, created_at, expires_at, paid_at, seated_at, refunded_at, refund_id, refund_asked_at,
    refunded_cents, purpose, subject, context)
  select id, event_uid, user_id, email, name, kind, cents, currency, checkout_session_id, checkout_url, payment_intent_id, status,
    tries, next_at, lease_until, last_error, refund_reason, created_at, expires_at, paid_at, seated_at, refunded_at, refund_id, refund_asked_at,
    refunded_cents, purpose, subject, context from event_tickets;
drop table event_tickets;
alter table event_tickets_new rename to event_tickets;
create unique index event_tickets_live on event_tickets (event_uid, email) where status in ('open', 'paid', 'seated');
create index event_tickets_due on event_tickets (status, next_at);
create index event_tickets_user on event_tickets (user_id);
create index event_tickets_subject on event_tickets (purpose, subject);
