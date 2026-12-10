-- Admin Mail's Star (task TWCN-17, the Email Application layout): Gmail's STARRED label as a flag in the header cache,
-- kept in step both ways like the others. Rows cached before it read as not starred until their next label change or
-- the next backfill.
alter table gmail_messages add column starred integer not null default 0 check (starred in (0, 1));
