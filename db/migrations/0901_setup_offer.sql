-- (Named 0901 until the Captain numbers it.)
-- The price step 5 quoted her when she saved this card (the Captain's re-confirm ruling, SYE-57): JSON of the offer
-- (`Offer` in src/features/billing/price.ts), the text 'null' for the list price. Her start compares it, with the plan,
-- with what she qualifies for when it runs, and charges nothing she did not confirm. A row from before this migration
-- (saved only while payments were off on the live site) is null and compared by its plan alone.
alter table billing_setups add column offer text check (offer is null or (json_valid(offer) and length(offer) <= 200));
