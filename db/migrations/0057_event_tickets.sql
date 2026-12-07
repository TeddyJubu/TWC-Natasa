-- Tickets sold online (SYE-79, docs/superpowers/specs/2026-12-07-event-tickets-design.md): one row per ticket, from the
-- moment Stripe's Checkout opens. Its status is also its work queue: a `paid` ticket is due for its Cal seat, a
-- `refunding` one for its refund, each under a lease with retries (`tries`, `next_at`, `lease_until`). The amount is
-- fixed when Checkout opens. No card data: Stripe's ids only. `email` and `name` are nulled on erasure and 30 days after
-- the event; `user_id` goes with her account. One live ticket per address per event.
create table event_tickets (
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
  refund_asked_at integer
);
create unique index event_tickets_live on event_tickets (event_uid, email) where status in ('open', 'paid', 'seated');
create index event_tickets_due on event_tickets (status, next_at);
create index event_tickets_user on event_tickets (user_id);
