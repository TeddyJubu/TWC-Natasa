-- Who an event is for (SYE-54, membership spec §3): included for members of its constellation, open to guests through
-- the guest RSVP, or ticketed, with the member and guest price as the admin typed them (never worked out). Null says
-- nothing, and visitors RSVP as before. Prices are kept only for a ticketed event. A plain column add: no rebuild.
alter table event_settings add column access text check (access is null or access in ('members', 'guests', 'ticketed'));
alter table event_settings add column member_price text check (member_price is null or (access is 'ticketed' and length(member_price) between 1 and 40));
alter table event_settings add column guest_price text check (guest_price is null or (access is 'ticketed' and length(guest_price) between 1 and 40));
