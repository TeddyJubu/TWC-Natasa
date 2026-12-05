-- A duplicate application is closed, not decided (audit A-07, owner's yes to "Close as duplicate"). After 0027 an
-- application from someone who is already a member can be neither approved (a second welcome) nor declined (it is
-- not a decision on her), so it would sit in the pending list for good. `closed_as` takes it out of that list and
-- keeps it on file; the status stays 'pending' and nothing about her changes. Columns, not a fourth status: a new
-- value in the status CHECK means rebuilding the table, and the rebuild cascades into the rows that point at it.
-- Who closed it and when sit beside it, as reviewed_at / reviewed_by do for a decision (admin_actions' kinds are a
-- CHECK too). The code writes the three together and clears them together on Reopen.
alter table applications add column closed_as text check (closed_as is null or closed_as = 'duplicate');
alter table applications add column closed_at text;
alter table applications add column closed_by text references "user"(id) on delete set null;

-- A closed application takes no decision until it is reopened, also from code that doesn't know about closing (an
-- older build after a rollback): its status can't move while closed_as is set.
create trigger applications_closed_takes_no_decision before update of status on applications
  when old.closed_as is not null and new.closed_as is not null and new.status is not old.status
begin
  select raise(abort, 'application closed as a duplicate takes no decision');
end;
