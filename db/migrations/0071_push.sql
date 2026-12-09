-- Browser push (TWCN-19, PR 4; docs/agents/notifications.md).
--
-- A row of push_subscriptions is one browser on one device that she let the site notify: the push service's address
-- for it (an https URL of Apple's, Google's, Mozilla's or Microsoft's push service, checked in code) and the two keys
-- the browser made for it (RFC 8291: its P-256 public key and its 16-byte auth secret, base64url), with a short name
-- of the browser for her list. It goes when she turns that device off or removes it, when the push service says it is
-- gone (404 or 410), and with her account. One address is one device: subscribing it again under another account
-- moves it there.
create table push_subscriptions (
  id integer primary key,
  user_id text not null references "user"(id) on delete cascade,
  endpoint text not null unique check (length(endpoint) between 12 and 1000 and endpoint glob 'https://*'),
  p256dh text not null check (length(p256dh) = 87),
  auth text not null check (length(auth) = 22),
  label text not null check (length(label) between 1 and 60),
  created_at integer not null,
  last_success_at integer
);
create index push_subscriptions_user on push_subscriptions (user_id);

-- A push waiting to go to one device: the account it is for (a device that moves to another account never gets the
-- one it left), only the group it is about (the payload is a fixed line and a link chosen by the group, never a name
-- or a message), when it may go (after quiet hours) and its tries. Sent rows are deleted, and a row older than a day
-- is dropped unsent.
create table push_outbox (
  id integer primary key,
  subscription_id integer not null references push_subscriptions(id) on delete cascade,
  user_id text not null references "user"(id) on delete cascade,
  grp text not null check (length(grp) between 1 and 40 and grp glob '[a-z_]*'),
  created_at integer not null,
  next_at integer not null,
  attempts integer not null default 0,
  claimed_at integer
);
create index push_outbox_due on push_outbox (next_at);
create index push_outbox_subscription on push_outbox (subscription_id);

-- Her choice of push for a group: null follows the default table in code (catalogue.ts), 0 off, 1 on.
alter table notification_prefs add column push integer check (push is null or push in (0, 1));
