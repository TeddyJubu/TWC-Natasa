-- The members' chat Rooms (/rooms; docs/agents/lexicon.md "Rooms"). A room is one channel (the catalogue is code,
-- src/features/rooms/channels.ts) in one constellation. Who may read, write or join is the server's
-- (src/features/rooms/rooms.server.ts); this file keeps integrity. Everything here goes with the account.

create table room_messages (
  -- Autoincrement: an id orders the room, pages back from it, and is never reused after a delete.
  id integer primary key autoincrement,
  constellation text not null check (constellation in ('nb', 'wq', 'sb', 'uptown', 'downtown')),
  channel text not null check (length(channel) between 1 and 32),
  author_id text not null references "user"(id) on delete cascade,
  body text not null check (length(trim(body)) > 0 and length(body) <= 1000),
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create index room_messages_room on room_messages (constellation, channel, id);
create index room_messages_recent on room_messages (constellation, channel, created_at, author_id);
create index room_messages_author on room_messages (author_id);

-- Who has joined a Private channel, in which constellation. Sensitive: read only for someone already in that room, so it
-- holds nothing else, not even when she joined. Leaving deletes the row.
create table room_members (
  constellation text not null check (constellation in ('nb', 'wq', 'sb', 'uptown', 'downtown')),
  channel text not null check (length(channel) between 1 and 32),
  user_id text not null references "user"(id) on delete cascade,
  primary key (constellation, channel, user_id)
) without rowid;
create index room_members_user on room_members (user_id);

-- "Show me as online": a row only while her switch is on (off is the default, and deletes it). `seen_at` (epoch ms) is the
-- last heartbeat of her open page, `constellation` whose rooms it showed; never which channel.
create table room_presence (
  user_id text primary key references "user"(id) on delete cascade,
  constellation text not null check (constellation in ('nb', 'wq', 'sb', 'uptown', 'downtown')),
  seen_at integer not null
) without rowid;
create index room_presence_seen on room_presence (constellation, seen_at);
