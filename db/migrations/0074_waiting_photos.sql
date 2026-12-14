-- A portrait an admin uploads for an imported member who has no account yet: it waits on her record, seen by admins
-- only, and becomes her own portrait at her first sign-in (src/features/members/claim-photo.ts). A file in the avatars
-- bucket, `waiting-<hash of her record's id>/…`, a folder no account id can be.
alter table legacy_members add column photo_path text check (photo_path is null or photo_path glob 'waiting-*/*');
