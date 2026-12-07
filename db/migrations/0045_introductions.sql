-- "Introduce me" (Nataša's Lexicon spec §5.6, §11; task SYE-59): a member introduces two other listed members by
-- email. One row per introduction, kept as a referral the Connector badge counts later (5 logged). Ids and the time
-- only: the introducer's line goes into the email and is never stored. Each id cascades from its account, so deleting
-- any of the three accounts erases the row.
create table referrals (
  id integer primary key,
  kind text not null default 'introduction' check (kind in ('introduction')),
  introducer_id text not null references "user"(id) on delete cascade,
  member_a_id text not null references "user"(id) on delete cascade,
  member_b_id text not null references "user"(id) on delete cascade,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  check (member_a_id <> member_b_id and introducer_id <> member_a_id and introducer_id <> member_b_id)
);
create index referrals_introducer on referrals (introducer_id, created_at);
create index referrals_pair on referrals (member_a_id, member_b_id, created_at);
create index referrals_member_b on referrals (member_b_id);
