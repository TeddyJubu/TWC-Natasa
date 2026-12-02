-- The members' private calendar feed (GET /api/calendar/<token>.ics): one link per account, which a calendar app fetches
-- with no cookie. Only the token's SHA-256 is stored; the link is shown to her once. "Get a new link" replaces the row,
-- "Turn off" deletes it, and it goes with her account. Every fetch checks she is still an approved member or admin.
create table calendar_feeds (
  user_id text primary key references "user"(id) on delete cascade,
  token_hash text not null unique check (length(token_hash) = 64 and token_hash not glob '*[^0-9a-f]*'),
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
