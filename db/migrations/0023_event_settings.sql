-- What we keep about a Cal event that Cal has no field for, by its uid. members_only = 1: only approved members and
-- admins may reach it (also hidden in Cal). No row means no such rule.
create table event_settings (
  event_uid text primary key check (length(event_uid) between 1 and 64),
  members_only integer not null default 0 check (members_only in (0, 1)),
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
