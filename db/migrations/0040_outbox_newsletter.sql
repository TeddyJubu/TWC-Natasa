-- migrate: foreign_keys off
-- The newsletter opt-in on the outbox (audit A-06, task M-7a): a Beehiiv subscribe is a row of kind 'newsletter',
-- written with the change it follows (the application or the sign-up) and sent by the same worker with the same
-- retries. `recipient` is the address, `body` the JSON of what Beehiiv is asked (utm fields and whether it is quiet;
-- never the key, which is read at send time). A newsletter row counts towards neither cap (src/server/outbox.ts).
-- It waits as `queued` and is in flight as `posting`, never `pending` or `sending`: a release from before this one,
-- running on this database after a rollback, only ever reads those two, so it can't send an opt-in as a mail.
-- Widening the `kind` check needs a rebuild: every row, the three indexes and the topic column (0036) are kept.
create table outbox_new (
  id integer primary key,
  kind text not null check (kind in ('email', 'newsletter')),
  recipient text not null check (length(recipient) between 3 and 320 and recipient = lower(recipient)),
  subject text not null check (length(subject) between 1 and 300),
  body text not null check (length(body) between 1 and 100000),
  status text not null default 'pending' check (status in ('pending', 'sending', 'queued', 'posting', 'sent', 'failed', 'capped')),
  attempts integer not null default 0 check (attempts >= 0),
  next_at integer not null,
  claimed_at integer,
  last_error text check (last_error is null or last_error in ('not-configured', 'send-failed', 'recipient-cap', 'lease-expired')),
  created_at integer not null,
  updated_at integer not null,
  topic text check (topic is null or length(topic) between 1 and 200),
  check ((status in ('sending', 'posting')) = (claimed_at is not null)),
  check ((kind = 'newsletter') = (status in ('queued', 'posting')) or status in ('sent', 'failed', 'capped'))
);
insert into outbox_new (id, kind, recipient, subject, body, status, attempts, next_at, claimed_at, last_error, created_at, updated_at, topic)
  select id, kind, recipient, subject, body, status, attempts, next_at, claimed_at, last_error, created_at, updated_at, topic from outbox;
drop table outbox;
alter table outbox_new rename to outbox;
create index outbox_due on outbox (status, next_at);
create index outbox_recipient on outbox (recipient, status, updated_at);
create index outbox_topic on outbox (topic, recipient) where topic is not null;
