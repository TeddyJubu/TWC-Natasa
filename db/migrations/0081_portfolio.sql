-- A member's portfolio: a few photos of her own work on "My profile" (/account) and her Lexicon page (the canvas's
-- Portfolio block; docs/agents/lexicon.md). `path` is a file in the avatars bucket, `<her id>/portfolio-…`, so the folder's
-- rule says who sees it and it goes with her account; `alt` is her own line on what it shows, read out in its place.
create table portfolio_photos (
  id integer primary key autoincrement,
  user_id text not null references "user"(id) on delete cascade,
  path text not null unique check (path glob '*/portfolio-*'),
  alt text not null check (length(trim(alt)) > 0 and length(alt) <= 160),
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create index portfolio_photos_user on portfolio_photos (user_id, id);
