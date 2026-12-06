-- A guest's link to her own RSVP (audit A-34, task E-15b; owner's answer to question 10: a guest gets a confirmation
-- email with a link to change her answer, and a call's details only by email). The member links' table can't hold it:
-- its member_id is required and a guest has no profile. Only the token's SHA-256 is stored, as there. A link changes her
-- answer once: using it retires every link she holds for the event, and the change emails her a fresh one. It lasts
-- until the event ends; rows past that are deleted when the next link is made (src/features/cal/guest-links.server.ts).
create table guest_rsvp_links (
  id integer primary key,
  event_uid text not null check (length(event_uid) between 1 and 64),
  -- The calendar the event is on (null: the club's own), as the RSVP named it.
  business text check (business is null or length(business) between 1 and 100),
  email text not null check (length(email) between 3 and 320 and email = lower(email)),
  token_hash text not null unique check (length(token_hash) = 64 and token_hash not glob '*[^0-9a-f]*'),
  created_at integer not null,
  expires_at integer not null,
  used_at integer
);
create index guest_rsvp_links_holder on guest_rsvp_links (event_uid, email);
create index guest_rsvp_links_expiry on guest_rsvp_links (expires_at);
