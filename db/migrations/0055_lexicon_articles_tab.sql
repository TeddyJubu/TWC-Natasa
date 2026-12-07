-- migrate: foreign_keys off
-- (Numbered 0055 so the folder has no gap on main as it stands; the Captain gives it its final number.)
-- Articles and socials gets a visibility of its own, like the other Lexicon tabs (Lexicon spec §3: "She can set each
-- tab to: everyone, all members, my constellation only, or hidden"; default Everyone, prompts.ts TABS). SQLite can't
-- change a check constraint, so lexicon_tabs is rebuilt with 'articles' allowed; every row is kept as it was.
create table lexicon_tabs_new (
  user_id text not null references "user"(id) on delete cascade,
  tab text not null check (tab in ('story', 'business', 'looking', 'favorites', 'fun', 'month', 'articles')),
  visibility text not null check (visibility in ('everyone', 'members', 'constellation', 'hidden')),
  primary key (user_id, tab)
);
insert into lexicon_tabs_new (user_id, tab, visibility) select user_id, tab, visibility from lexicon_tabs;
drop table lexicon_tabs;
alter table lexicon_tabs_new rename to lexicon_tabs;
