-- What an event's people had last been told (its time, place and call, as JSON) when an admin made it a draft. A draft's
-- new time or place goes to nobody (audit A-39), so without this, people who had answered never heard of a move made
-- while it was one: publishing it again measures the change from these facts, tells them, and clears them. Null for an
-- event that isn't a draft, or was created as one. A plain column add: no rebuild.
alter table event_settings add column told_facts text;
