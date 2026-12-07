-- Refunds Stripe reports on a ticket's payment (SYE-79, slice T3). `refunded_cents` is how much of a ticket Stripe has
-- already refunded (a refund made in its dashboard, in part or in full), so a later refund asks only for what is left.
-- `stripe_refunds_seen` keeps a `charge.refunded` whose payment the site hasn't recorded yet (Stripe's events can
-- arrive in any order): the paid Checkout that records it applies the refund at once. Stripe's ids and amounts only.
alter table event_tickets add column refunded_cents integer not null default 0 check (refunded_cents >= 0);
create table stripe_refunds_seen (
  payment_intent_id text primary key check (length(payment_intent_id) between 1 and 255),
  amount_refunded integer not null check (amount_refunded >= 0),
  seen_at integer not null
);
