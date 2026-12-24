-- An admin is a member who also runs the club (owner's decision, 2026-12-21; the developer's go-ahead, 2026-12-23): she has a
-- normal profile, approved, with the next catalogue number (the profiles_approved trigger of 0001 assigns it and member_since)
-- and listed in the directory like any member. This brings the admins already there to that; admin-emails.ts does the same for
-- an account that becomes one. An approved admin keeps what she had saved. No payment or tier is created: a tier is a
-- subscription's, and an admin without one is a member without a paid plan.
update profiles set status = 'approved', directory_visible = 1
  where status <> 'approved' and id in (select r.user_id from user_roles r join "user" u on u.id = r.user_id
    where r.role = 'admin' and lower(u.email) not like '%@thewomenscollective.club');
-- An account at the club's own address (its support mailbox) is no member (owner's answer, 2026-12-24): it stays an admin,
-- with no number and no place in the directory.
-- An approved admin whose card was left unlisted keeps her choice (she may have hidden herself); only the ones just approved are listed.
--
-- The emailed-code table of 0038 is dropped: the code step is gone (2026-12-21), nothing reads or writes it. The two marks
-- (user.twoFactorEnabled, session.secondFactor) stay as unused columns; dropping a column with a check would be a rebuild.
drop table twoFactor;
