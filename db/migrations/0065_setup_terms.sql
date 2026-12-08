-- (Number 0065 is the Captain's.)
-- The price step 5 quoted her when she saved this card (the Captain's re-confirm ruling, SYE-57): JSON of the plan's
-- list amount, its currency and the offer (`Terms` in src/features/billing/price.server.ts; `Offer` in price.ts). Her
-- start compares it, with the plan, with what she qualifies for when it runs, and charges nothing she did not confirm.
-- A row from before this migration (saved only while payments were off on the live site) is null and compared by its
-- plan alone.
alter table billing_setups add column terms text check (terms is null or (json_valid(terms) and length(terms) <= 200));
