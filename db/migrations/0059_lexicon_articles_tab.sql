-- migrate: foreign_keys off
-- (Numbered 0059, the number the Captain gave it: 0055 Bring a guest, 0056 and 0057 tickets and 0058 Business extras come first.)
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
-- Her Instagram and LinkedIn were read with My business's visibility until now and are read with this tab's from here
-- on: where she had narrowed My business and set either link, the new tab starts as narrow, so no link reaches a
-- reader it didn't reach before (her articles, shown to every reader of her page until now, only narrow with it).
insert into lexicon_tabs (user_id, tab, visibility)
  select user_id, 'articles', visibility from lexicon_tabs
  where tab = 'business' and visibility <> 'everyone'
    and user_id in (select user_id from lexicon_answers where prompt in ('instagram', 'linkedin'));
