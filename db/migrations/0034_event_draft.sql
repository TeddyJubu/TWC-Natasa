-- A draft event (audit A-39, task E-10; owner's answer 2026-12-05, question 8: a draft is invisible until published):
-- draft = 1 means only admins may open it. It is also hidden in Cal, so it is on no list; the app refuses it to
-- everyone else by uid or slug, its cover, its RSVPs and its waitlist. A plain column add: no rebuild.
alter table event_settings add column draft integer not null default 0 check (draft in (0, 1));
