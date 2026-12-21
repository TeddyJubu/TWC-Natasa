-- Following (owner's decision, 2026-12-21: the feed's Following tab stays inside the member's own constellation): a member
-- follows another member of her constellation, and her Following tab reads the posts of those she follows, newest first.
-- A follow is private to the follower: nothing is sent to the member followed, nobody counts them, and only the follower
-- reads her own rows (src/features/follows/). One row per pair (the primary key), never a member's own (the check). Both
-- ids cascade from their account, so deleting either account erases the row (erasePerson needs no line of its own).
-- Whether a pair still shares a constellation is asked when the rows are read, never stored: a follow whose pair has
-- moved apart stays here, unread, and counts again if they share a constellation once more.
create table follows (
  follower_id text not null references "user"(id) on delete cascade,
  followed_id text not null references "user"(id) on delete cascade,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (follower_id, followed_id),
  check (follower_id <> followed_id)
);
create index follows_followed on follows (followed_id);
