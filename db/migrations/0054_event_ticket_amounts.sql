-- Ticket prices as amounts (SYE-79, the event tickets design): a ticketed event's member and guest prices in cents,
-- beside #159's free-text labels, which stay what the page shows. `sell_online` is the admin's choice to sell tickets on
-- the site; it needs an amount and excludes paid at the door (0053). Plain column adds: no rebuild.
alter table event_settings add column member_cents integer check (member_cents is null or (access is 'ticketed' and member_cents between 0 and 100000));
alter table event_settings add column guest_cents integer check (guest_cents is null or (access is 'ticketed' and guest_cents between 0 and 100000));
alter table event_settings add column sell_online integer not null default 0 check (sell_online in (0, 1)
  and (sell_online = 0 or (access is 'ticketed' and pay_at_door = 0 and (member_cents is not null or guest_cents is not null))));

-- A label that is exactly an amount ($30, $12.50) gets its cents; any other text ("$15, Zelle at the door") stays a label.
update event_settings set member_cents = cast(round(cast(substr(member_price, 2) as real) * 100) as integer)
  where access is 'ticketed' and member_price glob '$[0-9]*' and substr(member_price, 2) not glob '*[^0-9.]*'
    and (instr(member_price, '.') = 0 or (instr(member_price, '.') = length(member_price) - 2 and substr(member_price, 2) not glob '*.*.*'))
    and length(member_price) <= 8 and cast(substr(member_price, 2) as real) <= 1000;
update event_settings set guest_cents = cast(round(cast(substr(guest_price, 2) as real) * 100) as integer)
  where access is 'ticketed' and guest_price glob '$[0-9]*' and substr(guest_price, 2) not glob '*[^0-9.]*'
    and (instr(guest_price, '.') = 0 or (instr(guest_price, '.') = length(guest_price) - 2 and substr(guest_price, 2) not glob '*.*.*'))
    and length(guest_price) <= 8 and cast(substr(guest_price, 2) as real) <= 1000;
