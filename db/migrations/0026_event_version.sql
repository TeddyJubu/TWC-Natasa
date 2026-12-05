-- How many times an event has been saved from this site. A save names the version it was loaded at and takes the next
-- one by a conditional update before Cal is called, so a save made from an older copy is refused instead of undoing a
-- later one (audit A-03). No row, or 0: never saved since this column.
alter table event_settings add column version integer not null default 0 check (version >= 0);
