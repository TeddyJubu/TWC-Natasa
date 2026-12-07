-- Articles (SYE-61; Lexicon spec §3 "Articles and socials", §8; Tiers spec §2): a member writes an article, publishes it
-- within her tier's monthly allowance (counted by the calendar month, in New York, of its first publishing, so an
-- article unpublished and published again counts once) and edits or unpublishes it. Everything hangs off her profile,
-- so a deleted account takes her articles with it. `body` is plain text with a small formatting subset, rendered as
-- elements, never HTML. `cover` is a file in her folder of the private `feed` bucket.
create table articles (
  id text primary key,
  author_id text not null references profiles (id) on delete cascade,
  slug text not null unique check (length(slug) between 1 and 120),
  title text not null check (length(trim(title)) between 1 and 160),
  body text not null check (length(trim(body)) between 1 and 20000),
  cover text check (cover is null or length(cover) between 1 and 200),
  status text not null default 'draft' check (status in ('draft', 'published')),
  published_at text,
  first_published_month text check (first_published_month is null or (first_published_month glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]' and substr(first_published_month, 6, 2) between '01' and '12')),
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  check (status = 'draft' or (published_at is not null and first_published_month is not null))
);
create index articles_author on articles (author_id, created_at desc);
create index articles_month on articles (author_id, first_published_month);

-- An admin lifts a member's allowance for one month (YYYY-MM, New York): she may then publish without the limit.
create table article_lifts (
  member_id text not null references profiles (id) on delete cascade,
  month text not null check (month glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]' and substr(month, 6, 2) between '01' and '12'),
  lifted_by text,
  lifted_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (member_id, month)
);

-- Each new article appears in the feed once, as a post that points at it; the feed shows it only while it is published.
alter table feed_posts add column article_id text references articles (id) on delete cascade;
create unique index feed_posts_article on feed_posts (article_id) where article_id is not null;
