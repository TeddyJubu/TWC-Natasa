-- The cover image of a member's page (owner's design of "My profile", 2026-12-19): a wide photo across the top of her
-- Lexicon page, behind her portrait. A file in the avatars bucket, `<her id>/cover-…`, so the folder's rule says who sees
-- it and it goes with her account; null until she adds one. As for her portrait, it can only name a file of her own.
alter table profiles add column cover_path text check (cover_path is null or substr(cover_path, 1, length(id) + 1) = id || '/');
