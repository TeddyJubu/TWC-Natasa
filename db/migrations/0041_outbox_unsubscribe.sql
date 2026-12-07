-- migrate: foreign_keys off
-- The newsletter step of erasing a person (audit A-22, task M-8b; owner's answer to question 36: erase her from the
-- newsletter too). Deleting her account queues an outbox row of kind 'unsubscribe' in the same transaction: the worker
-- deletes her subscription at Beehiiv with the outbox's retries, then removes the row and her `newsletter_subscribers`
-- claim. `recipient` is the address; `subject` and `body` say nothing about her.
-- It waits as `erase_queued` and is in flight as `erasing`. A release from before this one only ever claims
-- `pending` and `queued`, and would send any other kind as a mail or, as `queued`, subscribe her at Beehiiv: with
-- statuses of its own the row is never touched by it after a rollback, and the next release sends it.
-- Widening the `kind` and `status` checks needs a rebuild: every row, the three indexes and the topic column are kept.
create table outbox_new (
  id integer primary key,
  kind text not null check (kind in ('email', 'newsletter', 'unsubscribe')),
  recipient text not null check (length(recipient) between 3 and 320 and recipient = lower(recipient)),
  subject text not null check (length(subject) between 1 and 300),
  body text not null check (length(body) between 1 and 100000),
  status text not null default 'pending' check (status in ('pending', 'sending', 'queued', 'posting', 'erase_queued', 'erasing', 'sent', 'failed', 'capped')),
  attempts integer not null default 0 check (attempts >= 0),
  next_at integer not null,
  claimed_at integer,
  last_error text check (last_error is null or last_error in ('not-configured', 'send-failed', 'recipient-cap', 'lease-expired')),
  created_at integer not null,
  updated_at integer not null,
  topic text check (topic is null or length(topic) between 1 and 200),
  check ((status in ('sending', 'posting', 'erasing')) = (claimed_at is not null)),
  check ((kind = 'newsletter') = (status in ('queued', 'posting')) or status in ('sent', 'failed', 'capped')),
  check ((kind = 'unsubscribe') = (status in ('erase_queued', 'erasing')) or status in ('sent', 'failed', 'capped'))
);
insert into outbox_new (id, kind, recipient, subject, body, status, attempts, next_at, claimed_at, last_error, created_at, updated_at, topic)
  select id, kind, recipient, subject, body, status, attempts, next_at, claimed_at, last_error, created_at, updated_at, topic from outbox;
drop table outbox;
alter table outbox_new rename to outbox;
create index outbox_due on outbox (status, next_at);
create index outbox_recipient on outbox (recipient, status, updated_at);
create index outbox_topic on outbox (topic, recipient) where topic is not null;
