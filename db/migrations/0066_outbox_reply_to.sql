-- Reply-To on outbox mail (task TWCN-17, docs/superpowers/specs/2026-12-08-mailflare-design.md §4): a contact or
-- partnership alert to the admins carries the sender's address as its Reply-To while the Mailflare settings are on,
-- so answering the alert, from Mailflare or any mail app, reaches her rather than the site. NULL on every other row
-- and on every row while the settings are off. Lower case, printable ASCII without spaces, at most 254 characters:
-- the form's check module has already accepted it. Account deletion removes the rows that carry her address here too.
alter table outbox add column reply_to text check (reply_to is null or (length(reply_to) between 3 and 254
  and reply_to = lower(reply_to) and reply_to like '%_@_%' and reply_to not glob '*[^!-~]*'));
