-- Everyone who became a member in 2026 is a founding member (owner's decision, 2026-12-21): the Founding Member badge
-- (profiles.founding, 0042) is set by itself when a profile is first approved. A trigger, because a profile is approved
-- in several places: an admin's decision, the claim at sign-in, and the sign-up triggers of 0004, which no app code sees.
-- What counts is member_since (kept from the import when there is one, else now), up to the end of 31 December in New
-- York. First approval only (no catalogue number yet), so a badge an admin took off stays off if she is approved again.
-- Members approved before this were marked by hand the same day, each with its `member.tier` audit row; none is set here.
-- Nothing to do with founding_cohort (0044), which decides what she pays.
create trigger profiles_founding_2026 after update of status on profiles
  when new.status = 'approved' and old.status <> 'approved' and new.catalogue_number is null and new.founding = 0
    and coalesce(new.member_since, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) >= '2026-01-01'
    and coalesce(new.member_since, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) < '2027-01-01T05:00:00.000Z'
begin
  update profiles set founding = 1 where id = new.id;
end;
