-- How people come to an event (audit A-35, task E-9): the admin's stored answer, so whether a place is online is no
-- longer guessed from its text, and a call's link never sits in Cal's location, which visitors are shown. `mode` is
-- in_person, online or hybrid (null: saved before this, read from Cal's text as before until an admin saves it);
-- `join_details` is the call's link or dial-in, sent only to approved members, admins and a guest who answered Going
-- or Maybe. The address stays Cal's location. A plain column add: no rebuild.
alter table event_settings add column mode text check (mode is null or mode in ('in_person', 'online', 'hybrid'));
alter table event_settings add column join_details text check (join_details is null or length(join_details) between 1 and 500);
