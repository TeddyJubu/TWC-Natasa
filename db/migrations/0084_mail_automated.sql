-- Whether a cached Gmail message was sent by a machine (RFC 3834: Auto-Submitted, Precedence bulk/list, List-Id,
-- List-Unsubscribe), read by the sync from its headers, so an email.received automation never answers an auto-reply,
-- a receipt or a newsletter. 0 for the messages already cached; the sync sets it as it reads each one again.
alter table gmail_messages add column automated integer not null default 0 check (automated in (0, 1));
