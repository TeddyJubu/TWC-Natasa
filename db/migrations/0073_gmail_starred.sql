-- Admin Mail's Star (task TWCN-17, the Email Application layout): Gmail's STARRED label as a flag in the header cache,
-- kept in step both ways like the others.
alter table gmail_messages add column starred integer not null default 0 check (starred in (0, 1));
-- A connection made before this release has no star on any row it holds, and its first copy left Spam and Trash out.
-- Forgetting the history id makes the next sync run the first copy once more (paced and resumable, the rows already
-- held kept and shown meanwhile), which sets every flag from Gmail and brings in Spam and Trash.
update gmail_state set history_id = null;
