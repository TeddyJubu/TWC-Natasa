-- Reviewing an application only timestamps it (audit A-07, the second half of 0027). Since 0027 every decision sets
-- the profile in code (reviewApplication, setMemberStatus), and that code has been live for more than one release, so
-- the trigger's own profile update goes: a status written to an application moves no profile, whoever writes it.
drop trigger applications_review;
create trigger applications_review after update of status on applications
  when new.status is not old.status
begin
  update applications set reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = new.id;
end;
