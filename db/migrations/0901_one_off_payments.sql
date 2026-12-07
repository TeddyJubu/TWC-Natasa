-- (Named 0901 until the Captain confirms its number, expected 0064: the loader refuses the gap, so it cannot merge before then.)
-- One-off payments (SYE-86, docs/superpowers/specs/2026-12-07-headshot-payment-design.md): `event_tickets` (0058) holds
-- every one-off payment, not only tickets: its `purpose` (a ticket, or a headshot session), its `subject` (the event's
-- uid for a ticket, the member's id for a headshot) and `context` (what the purpose needs once paid: a headshot's date,
-- time and notes; nulled on erasure). A headshot's `event_uid` is `headshot:<its id>`, so one live row per address per
-- event still holds for tickets and never for sessions. A headshot booking names its payment (null when it was free,
-- included, or asked for before payments) and the New York year of her last included Business session.
alter table event_tickets add column purpose text not null default 'ticket' check (purpose in ('ticket', 'headshot'));
alter table event_tickets add column subject text check (subject is null or length(subject) between 1 and 64);
alter table event_tickets add column context text check (context is null or (json_valid(context) and length(context) <= 2000));
update event_tickets set subject = event_uid;
create index event_tickets_subject on event_tickets (purpose, subject);
alter table headshot_bookings add column payment_id text references event_tickets(id) on delete set null;
alter table headshot_bookings add column included_year text check (included_year is null or included_year glob '[0-9][0-9][0-9][0-9]');
