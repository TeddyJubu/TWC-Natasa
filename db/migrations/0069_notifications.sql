-- The bell (TWCN-19, PR 2; docs/agents/notifications.md): one row per notification on her bell, written by notify() in
-- the sender's transaction. A row holds ids and a link only: its line is fixed per kind in code
-- (`src/features/notifications/catalogue.ts`), never a copy of a message, a name or an event's title. Rows go after
-- 90 days (the daily prune) and with her account (cascade).
create table notifications (
  id integer primary key,
  user_id text not null references "user"(id) on delete cascade,
  kind text not null check (length(kind) between 1 and 60 and kind glob '[a-z]*' and kind not glob '*[^a-z_.]*'),
  link text not null check (length(link) between 1 and 300 and substr(link, 1, 1) = '/' and substr(link, 2, 1) <> '/'),
  -- Which thing it is about, as ids (the notice's outbox topic, such as an event's uid): a repeat about the same thing
  -- moves up instead of showing twice. Null: each one is its own.
  ref text check (ref is null or length(ref) between 1 and 200),
  created_at integer not null,
  read_at integer
);
create index notifications_user on notifications (user_id, created_at desc);
create index notifications_age on notifications (created_at);

-- Her bell choice for a group, beside its email choice: null follows the default table, as an email of null does.
alter table notification_prefs add column in_app integer check (in_app is null or in_app in (0, 1));
