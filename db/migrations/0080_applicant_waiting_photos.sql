-- A portrait an admin uploads for an approved applicant who has no account yet: it waits on her application, as one
-- waits on an imported member's record (0074), until her account page asks her whether it is her
-- (src/features/members/claim-photo.ts). A file in the avatars bucket, `waiting-<hash of the application's id>/…`.
alter table applications add column photo_path text check (photo_path is null or photo_path glob 'waiting-*/*');
