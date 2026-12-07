-- (Numbered 0051 while it sits on its pull request, the next free number on main; it becomes 0052, the number the Captain reserved for it, once 0051 is on main.)
-- The Business trial month (Tiers spec §4: "one free month of Business in spring 2027"; payments design B7, SYE-75):
-- an admin gives a member Business for a month, with no charge and no Stripe call. While it runs her tier is Business,
-- set by an admin; `business_trial_until` (ISO text, like the other dates on profiles) is when it ends, and
-- `business_trial_return` what she goes back to then: 'payment' (her tier follows her subscription again) or the tier
-- an admin had set. Both are set and cleared together, only by server code behind requireAdmin, or the hourly sweep.
alter table profiles add column business_trial_until text;
alter table profiles add column business_trial_return text
  check (business_trial_return is null or business_trial_return in ('payment', 'guest', 'member', 'business', 'nonprofit'));
