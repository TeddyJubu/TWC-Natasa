-- Stripe's events while payments are off (TWCN-18, the Captain's ruling 5): with the webhook secret set, the webhook still
-- checks and stores each event. One the site can't act on yet (a saved card, a ticket's or headshot's payment or
-- refund) is held: `held_at` is when it arrived, and the billing worker, once PAYMENTS_ENABLED is back on, reads it
-- again from Stripe (GET /v1/events/:id), applies it and clears `held_at`.
alter table billing_events add column held_at integer;
create index billing_events_held on billing_events (received_at) where held_at is not null;
