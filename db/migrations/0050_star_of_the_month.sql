-- Star of the Month, the one Lexicon badge an admin names with a table of its own (Nataša's spec "Member Card & Profile
-- Design — The Lexicon", §7; task SYE-64): one member per month (New York time), named or cleared by an admin through
-- setStarOfTheMonth (src/features/badges/badges.server.ts), which logs each change in audit_log. Her badge shows during
-- that month only. The other admin-set badges (Founding Member, Ambassador) are the profile flags of 0042.

create table star_of_the_month (
  -- YYYY-MM.
  month text not null primary key check (month glob '[0-9][0-9][0-9][0-9]-[0-1][0-9]' and substr(month, 6, 2) between '01' and '12'),
  user_id text not null references "user"(id) on delete cascade,
  set_by text references "user"(id) on delete set null,
  set_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create index star_of_the_month_user on star_of_the_month (user_id);
