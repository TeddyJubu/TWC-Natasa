-- SYE-84, three gaps in the Lexicon spec's conformance check (handoffs/natasa-specs/lexicon-conformance.md).
--
-- Book a coffee (Lexicon §3 cover buttons, §9): a member asks another for a coffee by email. One row per request,
-- ids and the time only (her note goes into the email and is never stored); one per pair per 30 days, counted here.
-- Each id cascades from its account, so deleting either account erases the row.
create table coffee_requests (
  id integer primary key,
  requester_id text not null references "user"(id) on delete cascade,
  member_id text not null references "user"(id) on delete cascade,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  check (requester_id <> member_id)
);
create index coffee_requests_requester on coffee_requests (requester_id, created_at);
create index coffee_requests_pair on coffee_requests (requester_id, member_id, created_at);
create index coffee_requests_member on coffee_requests (member_id);

-- "What she posts under Looking for appears in her constellation's feed, so others can reply" (§5.7): her answer is
-- one feed post of kind 'ask', marked here, at most one per member; it changes with her answer and goes when she clears it.
alter table feed_posts add column looking_for integer not null default 0 check (looking_for in (0, 1));
create unique index feed_posts_looking_for on feed_posts (author_id) where looking_for = 1;

-- Monday Highlights (Tiers §2, Lexicon §6): which member an admin picked for each Monday. Only the pick is kept; the
-- site sends and shows nothing. The pick goes with her account.
create table monday_highlights (
  week text primary key check (week glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  member_id text not null references "user"(id) on delete cascade,
  picked_by text references "user"(id) on delete set null,
  picked_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create index monday_highlights_member on monday_highlights (member_id, week);
