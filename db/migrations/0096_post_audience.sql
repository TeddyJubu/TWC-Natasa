-- 0096 — who can see it (Natasa's request, 2026-12-23: "go visible with NBWC, or TWC or beyond our galaxy (sharable)"):
-- each feed post and each article carries its writer's own choice. `area`: her constellation; `members`: every member of
-- the Collective; `public`: anyone with its link, signed in or not. What was written before keeps who could read it: a post its
-- constellation, an article every member. An article's feed post always goes where its article does.
alter table feed_posts add column audience text not null default 'area' check (audience in ('area', 'members', 'public'));
alter table articles add column audience text not null default 'members' check (audience in ('area', 'members', 'public'));
update feed_posts set audience = 'members' where article_id is not null;
