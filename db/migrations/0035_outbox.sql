-- The outbox (audit A-06, A-19 and section 4.4, task S-14): what must leave the server is a row here, written in the
-- same transaction as the change it announces (enqueueEmail in src/server/outbox.ts), and one worker in the process
-- sends it (sendEmail, with its timeout), retries with a pause and records the outcome. Times are epoch milliseconds.
-- `recipient` is the lower-cased address: the caps per recipient count by it, and account deletion removes its rows.
-- `last_error` is a fixed code only (sendEmail's reason or "lease-expired"), never a provider's message.
-- Finished rows (sent, failed, capped) are deleted 30 days after they finish.
create table outbox (
  id integer primary key,
  kind text not null check (kind in ('email')),
  recipient text not null check (length(recipient) between 3 and 320 and recipient = lower(recipient)),
  subject text not null check (length(subject) between 1 and 300),
  body text not null check (length(body) between 1 and 100000),
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'capped')),
  attempts integer not null default 0 check (attempts >= 0),
  next_at integer not null,
  claimed_at integer,
  last_error text check (last_error is null or last_error in ('not-configured', 'send-failed', 'recipient-cap', 'lease-expired')),
  created_at integer not null,
  updated_at integer not null,
  check ((status = 'sending') = (claimed_at is not null))
);
create index outbox_due on outbox (status, next_at);
create index outbox_recipient on outbox (recipient, status, updated_at);
