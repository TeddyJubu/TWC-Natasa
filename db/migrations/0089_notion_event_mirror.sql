-- The club's Notion events calendar mirrors the site's events, one way: the site is the master and Notion only shows
-- (docs/agents/cal-events.md "Notion events mirror", src/features/cal/notion-mirror.server.ts). One row per event the
-- mirror has shown or is about to show: the Notion page the mirror itself made (page_id; null until it has), the name and
-- time it wants Notion to show (the event's title with "Draft — " or "Cancelled — " in front when it is one, and its
-- start and end as the wall time of its own zone), a hash of those as Notion last received them (synced_hash, so a save
-- that changes none of them sends nothing), and how the last send went (a status, the tries so far, when the next is due
-- and the last failure's short code, never Notion's answer). Nothing else of an event is kept here or ever sent.
-- No foreign keys: an event lives in Cal, and an account's removal must never wait on this table.
create table notion_event_mirror (
  event_uid text primary key check (length(event_uid) between 1 and 64),
  page_id text check (page_id is null or length(page_id) between 1 and 64),
  want_name text not null check (length(want_name) between 1 and 400),
  want_start text not null check (length(want_start) between 10 and 40),
  want_end text check (want_end is null or length(want_end) between 10 and 40),
  want_zone text not null check (length(want_zone) between 1 and 64),
  want_hash text not null check (length(want_hash) = 64),
  synced_hash text check (synced_hash is null or length(synced_hash) = 64),
  status text not null default 'pending' check (status in ('pending', 'synced', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  next_at integer not null default 0,
  last_error text check (last_error is null or length(last_error) <= 32),
  last_at integer,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create index notion_event_mirror_due on notion_event_mirror (next_at) where status = 'pending';
