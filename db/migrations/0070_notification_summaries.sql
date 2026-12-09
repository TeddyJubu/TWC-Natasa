-- The daily and weekly summaries and the event reminders (TWCN-19, PR 3; docs/agents/notifications.md), sent only while
-- NOTIFY_NEW is "on".
--
-- notification_digest: a notification whose group she chose to get in a summary, kept until her next summary goes
-- (the day's at 09:00 New York, the week's on Monday at 09:00), when it is put in that one email and deleted. Its subject
-- and text are the email she would have got, as an outbox row holds them, and its topic is that email's (ids only,
-- such as lead:<id>), so erasing the other person in it deletes it as it deletes the outbox row. Deleting her account
-- deletes hers.
create table notification_digest (
  id integer primary key,
  user_id text not null references "user"(id) on delete cascade,
  grp text not null check (length(grp) between 1 and 40 and grp glob '[a-z_]*'),
  kind text not null check (length(kind) between 1 and 60),
  mode text not null check (mode in ('daily', 'weekly')),
  subject text not null check (length(subject) <= 300),
  body text not null check (length(body) <= 20000),
  topic text check (topic is null or length(topic) between 1 and 200),
  created_at integer not null
);
create index notification_digest_user on notification_digest (user_id, mode, created_at);
create index notification_digest_topic on notification_digest (topic) where topic is not null;

-- event_reminders: the day-before reminder each member was sent for each event, so a sweep that runs again (hourly,
-- or after a restart) sends none twice. Rows go 30 days after they were written, and with her account.
create table event_reminders (
  event_uid text not null check (length(event_uid) between 1 and 200),
  user_id text not null references "user"(id) on delete cascade,
  sent_at integer not null,
  primary key (event_uid, user_id)
);
create index event_reminders_age on event_reminders (sent_at);
