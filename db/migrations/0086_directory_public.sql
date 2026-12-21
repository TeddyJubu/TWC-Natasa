-- A member's own yes to being shown to visitors (owner's ask, 2026-12-21): her name and portrait, among at most six
-- others drawn at random, on the public /directory page, beside "Log in to see the full list and the map". Off for
-- everyone until she turns it on at /account; it is never inferred from `directory_visible` (members only) or from the
-- old `public_profile` (which publishes nothing).
-- It only counts while she is approved and listed: the trigger takes it off the moment either stops being true, so a
-- member who is hidden, declined or removed and later returns has to say yes again. The account's own deletion takes the
-- row (and the flag) with it.
alter table profiles add column directory_public integer not null default 0 check (directory_public in (0, 1));

create trigger profiles_directory_public_off after update of directory_visible, status on profiles
  when new.directory_public = 1 and (new.directory_visible = 0 or new.status <> 'approved')
begin
  update profiles set directory_public = 0 where id = new.id;
end;
