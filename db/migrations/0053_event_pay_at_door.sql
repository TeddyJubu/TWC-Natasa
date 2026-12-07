-- Paid at the door (SYE-69): a ticketed event whose prices are paid in person, such as by Zelle at the door. It keeps
-- the member and guest RSVP that a ticketed event otherwise closes ("Tickets open soon"), and says "Pay at the door".
-- Nothing here takes a payment. Only a ticketed event can be paid at the door. A plain column add: no rebuild.
alter table event_settings add column pay_at_door integer not null default 0 check (pay_at_door in (0, 1) and (pay_at_door = 0 or access is 'ticketed'));
