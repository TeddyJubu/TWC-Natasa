-- The newsfeed's reposts, quotes, saved posts, mentions, likes on replies, polls, edits, mutes and reports (owner's request,
-- 2026-12-27: "it should have all the core feature of x"; src/features/feed/). Who may read a post is still the feed's own
-- rule, asked each time (reach.ts): nothing here carries a post out of its writer's constellation. Every id cascades from
-- its account and its post, so deleting either takes the rows (erasePerson needs no line of its own).

-- A post passed on to the top of the feed again: once per member per post.
create table feed_reposts (
  post_id text not null references feed_posts (id) on delete cascade,
  member_id text not null references profiles (id) on delete cascade,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (post_id, member_id)
) without rowid;
create index feed_reposts_member on feed_reposts (member_id, created_at);

-- Kept for later. Private: only the member who saved it ever reads the row.
create table feed_saves (
  post_id text not null references feed_posts (id) on delete cascade,
  member_id text not null references profiles (id) on delete cascade,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (post_id, member_id)
) without rowid;
create index feed_saves_member on feed_saves (member_id, created_at);

create table feed_reply_loves (
  reply_id text not null references feed_replies (id) on delete cascade,
  member_id text not null references profiles (id) on delete cascade,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (reply_id, member_id)
) without rowid;
create index feed_reply_loves_member on feed_reply_loves (member_id);

-- Whom a post (reply_id null) or a reply names with @. `name` is what stands after the @ in its words, so the page can
-- link it; who she is now is read from her profile.
create table feed_mentions (
  id integer primary key,
  post_id text not null references feed_posts (id) on delete cascade,
  reply_id text references feed_replies (id) on delete cascade,
  member_id text not null references profiles (id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120)
);
create unique index feed_mentions_once on feed_mentions (post_id, coalesce(reply_id, ''), member_id);
create index feed_mentions_reply on feed_mentions (reply_id);
create index feed_mentions_member on feed_mentions (member_id);

-- One vote per member per poll, never changed. Votes are secret: the page is told counts and her own, nobody's name.
create table feed_votes (
  post_id text not null references feed_posts (id) on delete cascade,
  member_id text not null references profiles (id) on delete cascade,
  choice integer not null check (choice between 0 and 3),
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (post_id, member_id)
) without rowid;
create index feed_votes_member on feed_votes (member_id);

-- Members whose posts and reposts she doesn't want in her feed. Private to her, like a follow (0087).
create table feed_mutes (
  member_id text not null references profiles (id) on delete cascade,
  muted_id text not null references profiles (id) on delete cascade,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (member_id, muted_id),
  check (member_id <> muted_id)
) without rowid;
create index feed_mutes_muted on feed_mutes (muted_id);

-- A post a member asked the admins to look at: once per member per post, until an admin clears it or deletes the post.
create table feed_reports (
  post_id text not null references feed_posts (id) on delete cascade,
  member_id text not null references profiles (id) on delete cascade,
  reason text not null check (reason in ('selling', 'unkind', 'private', 'other')),
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (post_id, member_id)
) without rowid;
create index feed_reports_member on feed_reports (member_id);

-- The post a quote stands on. `quoted` stays 1 when that post is deleted, so the quote can say it is gone.
alter table feed_posts add column quote_id text references feed_posts (id) on delete set null;
alter table feed_posts add column quoted integer not null default 0 check (quoted in (0, 1));
create index feed_posts_quote on feed_posts (quote_id) where quote_id is not null;
-- {"choices": ["…", …2 to 4], "closes": "<ISO time>"}; null = no poll.
alter table feed_posts add column poll text check (poll is null or (json_valid(poll) and json_type(poll, '$.choices') = 'array' and json_array_length(poll, '$.choices') between 2 and 4 and json_type(poll, '$.closes') = 'text'));
-- When she last changed its words; null = as first posted.
alter table feed_posts add column edited_at text;
