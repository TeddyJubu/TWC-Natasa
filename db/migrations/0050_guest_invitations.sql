-- migrate: foreign_keys off
-- Bring a guest (task SYE-70; the Tiers spec §2 "Bring a guest" and §3 "First visit free by member invitation"). A
-- member invites one friend by name and email to an event that welcomes guests; the friend gets one email with a
-- personal link, a member_links row of the new purpose 'guest' minted for the inviting member (only its SHA-256 is
-- kept), opens it, reads the guest waiver and accepts it, which records when and the waiver's words she accepted, and
-- RSVPs her through Cal. Server: src/features/guest-invites/guest-invites.server.ts.
--
-- Widening member_links' purpose check needs a rebuild: every row and its index are kept; member_reviews and
-- spotlight_answers keep naming it by name.
create table member_links_new (
  id text primary key default (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + abs(random()) % 4, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  member_id text not null references profiles(id) on delete cascade,
  purpose text not null check (purpose in ('review', 'spotlight', 'guest')),
  token_hash text not null unique check (length(token_hash) = 64 and token_hash not glob '*[^0-9a-f]*'),
  created_by text references "user"(id) on delete set null,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at text not null,
  used_at text
);
-- Each row keeps its rowid: the admin's link states pick a member's newest link by max(rowid).
insert into member_links_new (rowid, id, member_id, purpose, token_hash, created_by, created_at, expires_at, used_at)
  select rowid, id, member_id, purpose, token_hash, created_by, created_at, expires_at, used_at from member_links;
drop table member_links;
alter table member_links_new rename to member_links;
create index member_links_member on member_links (member_id, purpose, created_at);

-- The waiver a guest accepts, as an admin wrote it, plain text. One row at most; while there is none, or its text is
-- empty, the whole feature is off: no invitation is offered, sent or accepted.
create table guest_waiver (
  id integer primary key check (id = 1),
  body text not null check (length(body) <= 20000),
  updated_by text references "user"(id) on delete set null,
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- One invitation: one guest per member per event, and one invitation per guest per event. A guest's first visit is the
-- free one: an address that has accepted an invitation is not invited again (checked by the server). Accepting stores
-- when, and the waiver's words she accepted, together.
create table guest_invitations (
  id text primary key default (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + abs(random()) % 4, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  member_id text not null references profiles(id) on delete cascade,
  link_id text unique references member_links(id) on delete set null,
  event_uid text not null check (length(event_uid) between 1 and 64),
  guest_name text not null check (length(guest_name) between 1 and 120),
  guest_email text not null check (length(guest_email) between 3 and 254 and guest_email = lower(trim(guest_email))),
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  accepted_at text,
  waiver text check (waiver is null or length(waiver) <= 20000),
  check ((accepted_at is null) = (waiver is null)),
  unique (member_id, event_uid),
  unique (event_uid, guest_email)
);
create index guest_invitations_email on guest_invitations (guest_email, accepted_at);
