-- 0095 — draft accounts (owner's request, 2026-12-28): an account the club made for someone whose application it had
-- approved, filled in from that application, which nobody but its owner can switch on. A draft is a row here whose
-- "user" is still unconfirmed: it has no password and no sign-in, its profile is pending and unlisted. She accepts it
-- from her own mailbox (choosing a password) or by signing in with Google, which confirms the address; the user_verified
-- trigger (0004) then approves her as at any sign-up. The row stays, so who came in through a draft can be counted.
create table draft_accounts (
  user_id text primary key references "user"(id) on delete cascade,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Whoever writes it, a draft is neither approved nor shown before she accepts.
create trigger draft_accounts_stay_private before update of status, directory_visible, public_profile, directory_public on profiles
  when (new.status = 'approved' or new.directory_visible = 1 or new.public_profile = 1 or new.directory_public = 1)
    and exists (select 1 from draft_accounts d join "user" u on u.id = d.user_id where d.user_id = new.id and u.emailVerified = 0)
begin
  select raise(abort, 'a draft account is switched on only by its owner');
end;
