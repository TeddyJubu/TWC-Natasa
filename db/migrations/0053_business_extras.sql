-- Business extras (the Lexicon spec §8 "Extras": "a lead form and profile views and clicks"; Tiers §2 Profile, Business:
-- "lead form, profile stats"; SYE-78). Who may send, read or count is the server's (src/features/leads/leads.server.ts,
-- gated by entitlements.ts); this file keeps integrity. Either account's deletion takes a lead.

-- A message one member sends a Business member from her profile's lead form: the sender's name as her profile had it
-- when she sent it, and plain text. Listed for the owner on /account until she deletes it; never an address. Its ids
-- are never reused (autoincrement), so a stale tab's Delete can't reach a later lead.
create table profile_leads (
  id integer primary key autoincrement,
  owner_id text not null references "user"(id) on delete cascade,
  sender_id text not null references "user"(id) on delete cascade,
  sender_name text not null check (length(trim(sender_name)) between 1 and 120),
  message text not null check (length(trim(message)) between 1 and 1000),
  created_at integer not null,
  read_at integer,
  check (owner_id <> sender_id)
);
create index profile_leads_owner on profile_leads (owner_id, created_at);
create index profile_leads_sender on profile_leads (sender_id, created_at);

-- Her profile's numbers, for her eyes only: views by members (a count, never who) and lead-form sends, one row per
-- day (New York), kept STATS_DAYS (leads.server.ts) and deleted with her account.
create table profile_stats_daily (
  owner_id text not null references "user"(id) on delete cascade,
  day text not null check (day glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  views integer not null default 0 check (views >= 0),
  leads integer not null default 0 check (leads >= 0),
  primary key (owner_id, day)
);
