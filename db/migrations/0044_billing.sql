-- (Numbered 0044 while it sits on its pull request, the next free number; it becomes 0045, the number reserved for it, once 0044 is on main.)
-- Membership payments, slice B1 (docs/superpowers/specs/2026-12-07-membership-payments-design.md, "Data model"; SYE-57):
-- where the club's Stripe subscriptions are mirrored, and what on the member only the server sets. Nothing writes here
-- until PAYMENTS_ENABLED and the slices after this one; this file keeps integrity. Times are milliseconds since the
-- epoch, like the outbox's; the two dates on `profiles` are ISO text, like every other date there. No address or
-- name is kept: billing is tied to an application, then to an account, and otherwise holds only Stripe's ids, so a deleted account leaves rows that name no one (`on delete set null`).
-- The plan keys below are PLAN_KEYS in src/features/billing/plans.ts (plans.test.ts compares them).

-- Set only by the server: an admin behind requireAdmin (with a logAudit row) or Stripe's signed events.
alter table profiles add column tier_source text not null default 'admin' check (tier_source in ('admin', 'payment'));
alter table profiles add column founding_cohort text check (founding_cohort is null or founding_cohort in ('nb50', 'wq12', 'registered_2026'));
alter table profiles add column nonprofit_verified_at text;
alter table profiles add column first_year_used_at text;

-- One Stripe Customer per person: per application until an account claims it, then per account.
create table billing_customers (
  id integer primary key,
  application_id text unique references applications(id) on delete set null,
  user_id text unique references "user"(id) on delete set null,
  stripe_customer_id text unique check (stripe_customer_id is null or (length(stripe_customer_id) <= 255 and stripe_customer_id glob 'cus_?*')),
  created_at integer not null
);

-- A card saved on Stripe's Checkout (setup mode) for the plan she chose; her newest saved one is the one charged.
create table billing_setups (
  id integer primary key,
  application_id text not null references applications(id) on delete cascade,
  billing_customer_id integer not null references billing_customers(id) on delete cascade,
  checkout_session_id text unique check (checkout_session_id is null or (length(checkout_session_id) <= 255 and checkout_session_id glob 'cs_?*')),
  payment_method_id text check (payment_method_id is null or (length(payment_method_id) <= 255 and payment_method_id glob 'pm_?*')),
  plan text not null check (plan in ('member_monthly', 'member_yearly', 'business_monthly', 'business_yearly', 'nonprofit_yearly', 'founder_business_monthly', 'founder_business_yearly')),
  saved_at integer,
  superseded_at integer,
  created_at integer not null,
  check ((payment_method_id is null) = (saved_at is null))
);
create index billing_setups_customer on billing_setups (billing_customer_id, saved_at);

-- Calls to Stripe, written in the deciding transaction and run by one worker after the commit, like the outbox. The
-- payload snapshots the Stripe ids and amounts a job needs, never a person; `idempotency_key` is Stripe's too.
create table billing_jobs (
  id integer primary key,
  kind text not null check (kind in ('start_subscription', 'sync_subscription', 'refund', 'cancel_now')),
  user_id text references "user"(id) on delete set null,
  payload text not null check (length(payload) <= 4000 and json_valid(payload) and json_type(payload) = 'object'),
  idempotency_key text not null unique check (length(idempotency_key) between 1 and 200),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'void')),
  tries integer not null default 0 check (tries >= 0),
  next_at integer not null,
  claimed_at integer,
  last_error text check (last_error is null or (length(last_error) between 1 and 40 and last_error not glob '*[^a-z0-9-]*')),
  created_at integer not null,
  updated_at integer not null,
  check ((status = 'running') = (claimed_at is not null))
);
create index billing_jobs_due on billing_jobs (status, next_at);
create index billing_jobs_user on billing_jobs (user_id, kind, status);

-- Every subscription she has had. `starting` is ours: the claim made before Stripe is called (its job's lease in
-- `claimed_at`), and `start_failed` when that start gave up; the rest are Stripe's statuses. At most one live one per
-- member: the partial unique index is the per-member lock a start takes.
create table subscriptions (
  id integer primary key,
  user_id text references "user"(id) on delete set null,
  job_id integer references billing_jobs(id) on delete set null,
  stripe_subscription_id text unique check (stripe_subscription_id is null or (length(stripe_subscription_id) <= 255 and stripe_subscription_id glob 'sub_?*')),
  stripe_customer_id text not null check (length(stripe_customer_id) <= 255 and stripe_customer_id glob 'cus_?*'),
  plan text not null check (plan in ('member_monthly', 'member_yearly', 'business_monthly', 'business_yearly', 'nonprofit_yearly', 'founder_business_monthly', 'founder_business_yearly')),
  status text not null check (status in ('starting', 'start_failed', 'trialing', 'active', 'past_due', 'paused', 'incomplete', 'incomplete_expired', 'canceled', 'unpaid')),
  current_period_start integer,
  current_period_end integer,
  trial_end integer,
  minimum_until integer,
  cancel_at integer,
  canceled_at integer,
  latest_invoice_id text check (latest_invoice_id is null or (length(latest_invoice_id) <= 255 and latest_invoice_id glob 'in_?*')),
  latest_paid_at integer,
  latest_paid_cents integer check (latest_paid_cents is null or latest_paid_cents >= 0),
  claimed_at integer,
  synced_at integer,
  created_at integer not null,
  updated_at integer not null,
  check (stripe_subscription_id is not null or status in ('starting', 'start_failed')),
  check ((claimed_at is not null) = (status = 'starting'))
);
create unique index subscriptions_live on subscriptions (user_id)
  where status in ('starting', 'trialing', 'active', 'past_due', 'paused', 'incomplete');
create index subscriptions_customer on subscriptions (stripe_customer_id);

-- Stripe's events as received: the webhook's idempotency record, by event id. Rows older than 90 days are removed.
create table billing_events (
  stripe_event_id text primary key check (length(stripe_event_id) <= 255 and stripe_event_id glob 'evt_?*'),
  type text not null check (length(type) between 1 and 100),
  object_id text check (object_id is null or length(object_id) <= 255),
  received_at integer not null,
  applied_at integer
);
create index billing_events_received on billing_events (received_at);

-- One renewal reminder per subscription and period end, however many sweeps run.
create table billing_reminders (
  subscription_id integer not null references subscriptions(id) on delete cascade,
  period_end integer not null,
  sent_at integer not null,
  primary key (subscription_id, period_end)
);
