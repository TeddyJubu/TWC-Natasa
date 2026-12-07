-- The Guestbook (Nataša's spec "Member Card & Profile Design — The Lexicon", §3, §5.5, §11): short notes members leave on
-- another member's profile, shown only after she approves them. Who may write, read or decide is the server's
-- (src/features/guestbook/guestbook.server.ts); this file keeps integrity. Either account's deletion takes the note.

-- Who may read her Guestbook tab, with the Lexicon's values (src/features/lexicon/prompts.ts); "members" by default (§3).
alter table profiles add column guestbook_visibility text not null default 'members'
  check (guestbook_visibility in ('everyone', 'members', 'constellation', 'hidden'));

-- One note per writer on one member's profile: pending until she decides, then approved (shown) or declined (hidden;
-- also what "remove" does to an approved note). Plain text, at most 280 characters.
create table guestbook_notes (
  id integer primary key,
  owner_id text not null references "user"(id) on delete cascade,
  writer_id text not null references "user"(id) on delete cascade,
  body text not null check (length(trim(body)) between 1 and 280),
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  decided_at text,
  check (owner_id <> writer_id),
  unique (owner_id, writer_id)
);
create index guestbook_notes_owner on guestbook_notes (owner_id, status);
create index guestbook_notes_writer on guestbook_notes (writer_id);
