-- Notification preferences (TWCN-19, PR 1; docs/agents/notifications.md). A row holds the choices she made for one group
-- of notifications, a column per channel; a null column (and a group she never touched, which has no row) follows the
-- default table in code
-- (`src/features/notifications/catalogue.ts`), so changing a default changes it for everyone who never chose. Required
-- groups (account and security, decisions, payments) are never stored: the code refuses them. Deleting her account
-- deletes her rows.
create table notification_prefs (
  user_id text not null references "user"(id) on delete cascade,
  grp text not null check (length(grp) between 1 and 40 and grp glob '[a-z_]*'),
  email text check (email is null or email in ('now', 'daily', 'weekly', 'off')),
  updated_at integer not null,
  primary key (user_id, grp)
);

-- The headers an outbox mail is sent with, as a JSON object: an optional notification's List-Unsubscribe and
-- List-Unsubscribe-Post (RFC 8058), which Cloudflare Email Sending allows. Null for every mail without them. A release
-- from before this one ignores the column, so a rollback sends the mail without its headers, never without its body.
alter table outbox add column headers text check (headers is null or (json_valid(headers) and length(headers) <= 2000));
