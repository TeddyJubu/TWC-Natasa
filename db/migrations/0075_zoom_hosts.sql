-- The members' Zoom calendar (docs/agents/cal-events.md, "The Zoom calendar"): one row per request to host one of the
-- club's Zooms. A row is for a month, not a day: nobody has said how often the Zooms are or on which weekday, so
-- nothing here assumes one. A month may hold any number of requests and any number of confirmed hosts; only one
-- member's own standing request per month is unique. Nothing here is a Cal event: an admin adds that herself.
create table zoom_hosts (
  id text primary key check (length(id) between 1 and 64),
  user_id text not null references "user"(id) on delete cascade,
  month text not null check (month glob '[2-9][0-9][0-9][0-9]-[0-1][0-9]' and substr(month, 6) between '01' and '12'),
  topic text not null check (length(trim(topic)) between 1 and 120),
  note text not null default '' check (length(note) <= 500),
  -- The day and the time (New York's) she would like, and the ones the club settled on. A time only with a day.
  preferred_date text check (preferred_date is null or (length(preferred_date) = 10 and date(preferred_date) is preferred_date and substr(preferred_date, 1, 7) = month)),
  preferred_time text check (preferred_time is null or (preferred_date is not null and length(preferred_time) = 5 and strftime('%H:%M', preferred_time) is preferred_time)),
  zoom_date text check (zoom_date is null or (length(zoom_date) = 10 and date(zoom_date) is zoom_date and substr(zoom_date, 1, 7) = month)),
  zoom_time text check (zoom_time is null or (zoom_date is not null and length(zoom_time) = 5 and strftime('%H:%M', zoom_time) is zoom_time)),
  status text not null default 'requested' check (status in ('requested', 'confirmed', 'declined', 'withdrawn')),
  created_at integer not null,
  decided_at integer,
  decided_by text references "user"(id) on delete set null
);
create index zoom_hosts_month on zoom_hosts (month, status);
create unique index zoom_hosts_standing on zoom_hosts (user_id, month) where status in ('requested', 'confirmed');
