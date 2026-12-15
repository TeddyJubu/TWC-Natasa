-- migrate: foreign_keys off
-- A mail the provider refuses for its address (Cloudflare's 10205, "recipient suppressed": the address bounced before
-- or is on the suppression list) fails at once with `last_error = 'suppressed'` instead of being retried six times:
-- no retry can deliver it. Such a row is about one address, not the mail system, so the deep check (/status/mail)
-- passes it by, and the admin reads it on her row as an address that refuses mail.
-- Widening the `last_error` check needs a rebuild: every row, the three indexes and the topic, headers and look
-- columns are kept. The weekly email's trigger on `profiles` names `outbox`, so it is dropped first and made again
-- after, as 0051 wrote it (a rename re-reads every trigger, and one naming a table that is gone stops it).
drop trigger weekly_email_unapproved;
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
  last_error text check (last_error is null or last_error in ('not-configured', 'send-failed', 'recipient-cap', 'lease-expired', 'suppressed')),
  created_at integer not null,
  updated_at integer not null,
  topic text check (topic is null or length(topic) between 1 and 200),
  headers text check (headers is null or (json_valid(headers) and length(headers) <= 2000)),
  look text check (look is null or (json_valid(look) and length(look) <= 1000)),
  check ((status in ('sending', 'posting', 'erasing')) = (claimed_at is not null)),
  check ((kind = 'newsletter') = (status in ('queued', 'posting')) or status in ('sent', 'failed', 'capped')),
  check ((kind = 'unsubscribe') = (status in ('erase_queued', 'erasing')) or status in ('sent', 'failed', 'capped'))
);
insert into outbox_new (id, kind, recipient, subject, body, status, attempts, next_at, claimed_at, last_error, created_at, updated_at, topic, headers, look)
  select id, kind, recipient, subject, body, status, attempts, next_at, claimed_at, last_error, created_at, updated_at, topic, headers, look from outbox;
drop table outbox;
alter table outbox_new rename to outbox;
create index outbox_due on outbox (status, next_at);
create index outbox_recipient on outbox (recipient, status, updated_at);
create index outbox_topic on outbox (topic, recipient) where topic is not null;
create trigger weekly_email_unapproved after update of status on profiles
when old.status = 'approved' and new.status is not 'approved'
begin
  delete from outbox where kind = 'email' and status = 'pending' and topic glob 'weekly:*'
    and recipient = (select lower(trim(email)) from "user" where id = new.id);
end;
