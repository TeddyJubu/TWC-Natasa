-- A decision on an application never moves an approved profile (audit A-07). The trigger of 0001 copied any new
-- application status onto the linked profile, so declining a member's second application ended her membership.
-- From here it moves a profile only while that profile is pending or declined; reviewApplication sets the profile
-- itself with the same rule, and refuses the decisions that would have demoted a member. The trigger stays for one
-- release so code from before this migration is safe on this database too; ending a membership is a decision on the
-- member (setMemberStatus), which writes the profile directly.
drop trigger applications_review;
create trigger applications_review after update of status on applications
  when new.status is not old.status
begin
  update applications set reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = new.id;
  update profiles set status = new.status where id = new.user_id and status is not new.status and status is not 'approved';
end;
