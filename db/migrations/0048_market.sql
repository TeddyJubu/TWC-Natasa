-- My market (Nataša's Lexicon spec §3 "My market": items to sell, swap or give away, plus member-only offers; §8 tiers;
-- task SYE-65): a member's listings and who may read the tab. Who may read or write any of it is the server's
-- (src/features/market/market.server.ts); this file keeps integrity.

-- Who may read her My market tab, as the Lexicon's tabs (0042): members by default; "everyone" reads as members until
-- the owner's switch (LEXICON_EVERYONE) is on. Offers stay members-only whatever this says.
alter table profiles add column market_visibility text not null default 'members'
  check (market_visibility in ('everyone', 'members', 'constellation', 'hidden'));

-- One listing. A price only on something for sale, an end date only on an offer; text only, no photos and no payments.
create table market_items (
  id integer primary key autoincrement, -- never reused, so a stale edit from another tab can't land on a newer listing
  user_id text not null references "user"(id) on delete cascade,
  kind text not null check (kind in ('sell', 'swap', 'give', 'offer')),
  title text not null check (length(title) between 1 and 80),
  details text not null default '' check (length(details) <= 500),
  price text not null default '' check (length(price) <= 40 and (kind = 'sell' or price = '')),
  ends_on text check (ends_on is null or (kind = 'offer' and date(ends_on) is ends_on)),
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create index market_items_user on market_items (user_id, id);
