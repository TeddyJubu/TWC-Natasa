-- The price a member's subscription was made at (SYE-77): its item's amount (unit amount times quantity, in the
-- currency's smallest unit) and currency, as Stripe has them, written at the start and on every sync by
-- applySubscription. A price change moves the lookup key to a new Stripe price but leaves existing subscriptions on
-- the old one, so what she is quoted (the renewal reminder, her billing page, the admin's Details) is read from here,
-- never from PLANS. Null until a sync has written it; no subscriptions exist yet, so nothing is backfilled.
alter table subscriptions add column price_cents integer check (price_cents is null or price_cents >= 0);
alter table subscriptions add column currency text check (currency is null or (length(currency) = 3 and currency glob '[a-z][a-z][a-z]'));
