-- migrate: foreign_keys off
-- Asking for an event (owner's request, 2026-12-14): /events/propose and /events/host store each request in the same admin
-- inbox as /contact and /partnerships, as two kinds of their own. SQLite can't change a check constraint, so
-- inbox_messages is rebuilt with them allowed and the four facts only they have; every row is kept as it was.
create table inbox_messages_new (
  id text primary key default (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + abs(random()) % 4, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  kind text not null check (kind in ('contact', 'partnership', 'event_proposal', 'event_host')),
  name text not null check (length(name) between 1 and 120),
  email text not null check (length(email) <= 254 and email like '%_@_%._%' and email not glob '*[
]*' and email not like '%@%@%'),
  -- contact only: one of the form's topic labels (the label, so a renamed topic never rewrites old messages)
  topic text check (topic is null or length(topic) <= 120),
  -- partnership: her business; event_host: the venue or business she offers
  business text check (business is null or length(business) <= 120),
  -- partnership only
  collaboration_type text check (collaboration_type is null or collaboration_type in ('host', 'teach', 'supply', 'support', 'other')),
  -- both event kinds: the constellation and the type of event as the form names them (checked in code, so a new one needs no migration)
  constellation text check (constellation is null or length(constellation) between 1 and 60),
  event_type text check (event_type is null or length(event_type) between 1 and 60),
  -- event_host only, both optional: the address or neighborhood, and how many guests fit, in her words
  place text check (place is null or length(place) <= 200),
  guests text check (guests is null or length(guests) <= 60),
  -- event_host's "Anything else?" may be left empty; every other kind says something
  message text not null check (length(message) <= 5000 and (length(message) >= 1 or kind = 'event_host')),
  status text not null default 'new' check (status in ('new', 'archived')),
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  check ((kind in ('contact', 'partnership') and constellation is null and event_type is null and place is null and guests is null
          and ((kind = 'contact' and topic is not null and business is null and collaboration_type is null)
            or (kind = 'partnership' and topic is null and collaboration_type is not null)))
      or (kind in ('event_proposal', 'event_host') and topic is null and collaboration_type is null
          and constellation is not null and event_type is not null
          and ((kind = 'event_proposal' and business is null and place is null and guests is null)
            or (kind = 'event_host' and business is not null))))
);
insert into inbox_messages_new (rowid, id, kind, name, email, topic, business, collaboration_type, message, status, created_at)
  select rowid, id, kind, name, email, topic, business, collaboration_type, message, status, created_at from inbox_messages;
drop table inbox_messages;
alter table inbox_messages_new rename to inbox_messages;
create index inbox_messages_status_created on inbox_messages (status, created_at);
