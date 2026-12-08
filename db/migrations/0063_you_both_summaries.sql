-- SYE-94, the Lexicon's "You both" summary (spec §11.10; docs/superpowers/specs/2026-12-07-lexicon-ai-design.md): one
-- sentence a model wrote from the facts two members share, as one reader sees another's profile. One row per reader and
-- owner, with a SHA-256 of the facts it was written from: a row whose hash no longer matches is never shown. Both ids
-- cascade from their accounts, so erasing either removes it. Nothing here is written while the AI parts are off.
create table you_both_summaries (
  reader_id text not null references "user"(id) on delete cascade,
  owner_id text not null references "user"(id) on delete cascade,
  facts_hash text not null check (length(facts_hash) = 64),
  summary text not null check (length(summary) between 1 and 200),
  written_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (reader_id, owner_id),
  check (reader_id <> owner_id)
) without rowid;
create index you_both_summaries_owner on you_both_summaries (owner_id);
