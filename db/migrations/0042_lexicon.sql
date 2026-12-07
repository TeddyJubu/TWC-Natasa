-- The Lexicon (Nataša's spec "Member Card & Profile Design — The Lexicon", §3, §4, §6, §11): a member's answers to
-- the prompt catalogue in src/features/lexicon/prompts.ts, who may read each profile tab, her "Currently" line, the
-- three answers her card's back shows, and the tier, founding and ambassador flags only an admin sets.
-- Who may read or write any of it is the server's (src/features/lexicon/lexicon.server.ts); this file keeps integrity.

-- Tier, founding and ambassador are admin-set, like status (ruling 6): until payments exist every member is "member".
alter table profiles add column tier text not null default 'member'
  check (tier in ('guest', 'member', 'business', 'nonprofit'));
alter table profiles add column founding integer not null default 0 check (founding in (0, 1));
alter table profiles add column ambassador integer not null default 0 check (ambassador in (0, 1));
-- Hers: a one-line status, and the prompts (a JSON array of ids, at most three) whose answers her card's back shows.
alter table profiles add column currently text not null default '' check (length(currently) <= 80);
alter table profiles add column card_prompts text not null default '[]'
  check (json_valid(card_prompts) and json_type(card_prompts) = 'array' and json_array_length(card_prompts) <= 3);

-- One structured answer per prompt (a JSON object whose shape the prompt's kind sets). The prompt id is checked
-- against the catalogue in code; here only its shape, so a new prompt needs no migration.
create table lexicon_answers (
  user_id text not null references "user"(id) on delete cascade,
  prompt text not null check (length(prompt) between 1 and 40 and prompt not glob '*[^a-z_]*'),
  value text not null check (length(value) <= 4000 and json_valid(value) and json_type(value) = 'object'),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (user_id, prompt)
);

-- The normalised keys an answer matches on ("You both", "Me too"; src/features/lexicon/normalise.ts), rewritten with
-- the answer in one transaction. Deleting the answer deletes its keys.
create table lexicon_keys (
  user_id text not null,
  prompt text not null,
  key text not null check (length(key) between 3 and 400),
  shown text not null check (length(shown) between 1 and 400),
  primary key (user_id, prompt, key),
  foreign key (user_id, prompt) references lexicon_answers (user_id, prompt) on delete cascade
);
create index lexicon_keys_match on lexicon_keys (prompt, key);

-- Who may read each tab of her profile; no row = the tab's default (prompts.ts TABS).
create table lexicon_tabs (
  user_id text not null references "user"(id) on delete cascade,
  tab text not null check (tab in ('story', 'business', 'looking', 'favorites', 'fun', 'month')),
  visibility text not null check (visibility in ('everyone', 'members', 'constellation', 'hidden')),
  primary key (user_id, tab)
);
