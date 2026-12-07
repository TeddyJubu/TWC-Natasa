-- Ticket prices as amounts (SYE-79, the event tickets design): a ticketed event's member and guest prices in cents,
-- beside #159's free-text labels, which stay what the page shows. `sell_online` is the admin's choice to sell tickets on
-- the site; it needs an amount and excludes paid at the door (0053). Plain column adds: no rebuild.
--
-- The release before this one still writes event_settings after a code-only rollback (README "Rolling back"): it sets
-- access, the labels and pay_at_door and knows nothing of these columns. So the rules that tie them to those columns are
-- not CHECKs, which would refuse that release's edits, but triggers: a new row is refused when it breaks them, and an
-- update brings the row back to them (cents and online sales go when the event stops being ticketed, paid at the door
-- turns online sales off, a label changed without its cents gets the cents its text says, none for other text, and online
-- sales go off when a price is no longer an amount the site can charge: text, or under Stripe's $0.50).
alter table event_settings add column member_cents integer check (member_cents is null or member_cents between 0 and 100000);
alter table event_settings add column guest_cents integer check (guest_cents is null or guest_cents between 0 and 100000);
alter table event_settings add column sell_online integer not null default 0 check (sell_online in (0, 1));

-- A label that is exactly an amount ($30, $12.50) gets its cents; any other text ("$15, Zelle at the door") stays a label.
update event_settings set member_cents = case when member_price glob '$[0-9]*' and substr(member_price, 2) not glob '*[^0-9.]*'
      and (instr(member_price, '.') = 0 or (instr(member_price, '.') = length(member_price) - 2 and substr(member_price, 2) not glob '*.*.*'))
      and length(member_price) <= 8 and cast(substr(member_price, 2) as real) <= 1000
    then cast(round(cast(substr(member_price, 2) as real) * 100) as integer) end where access is 'ticketed';
update event_settings set guest_cents = case when guest_price glob '$[0-9]*' and substr(guest_price, 2) not glob '*[^0-9.]*'
      and (instr(guest_price, '.') = 0 or (instr(guest_price, '.') = length(guest_price) - 2 and substr(guest_price, 2) not glob '*.*.*'))
      and length(guest_price) <= 8 and cast(substr(guest_price, 2) as real) <= 1000
    then cast(round(cast(substr(guest_price, 2) as real) * 100) as integer) end where access is 'ticketed';

create trigger event_settings_amounts_insert before insert on event_settings
  when ((new.member_cents is not null or new.guest_cents is not null or new.sell_online = 1) and new.access is not 'ticketed')
    or (new.sell_online = 1 and (new.pay_at_door = 1 or (new.member_cents is null and new.guest_cents is null)))
begin
  select raise(abort, 'event_settings: amounts and online sales are for a ticketed event, with an amount and not paid at the door');
end;

create trigger event_settings_amounts_update after update of access, member_price, guest_price, pay_at_door, member_cents, guest_cents, sell_online on event_settings
begin
  update event_settings set
    member_cents = case when new.access is not 'ticketed' then null
      when new.member_price is not old.member_price and new.member_cents is old.member_cents then case when new.member_price glob '$[0-9]*' and substr(new.member_price, 2) not glob '*[^0-9.]*'
      and (instr(new.member_price, '.') = 0 or (instr(new.member_price, '.') = length(new.member_price) - 2 and substr(new.member_price, 2) not glob '*.*.*'))
      and length(new.member_price) <= 8 and cast(substr(new.member_price, 2) as real) <= 1000
    then cast(round(cast(substr(new.member_price, 2) as real) * 100) as integer) end
      else new.member_cents end,
    guest_cents = case when new.access is not 'ticketed' then null
      when new.guest_price is not old.guest_price and new.guest_cents is old.guest_cents then case when new.guest_price glob '$[0-9]*' and substr(new.guest_price, 2) not glob '*[^0-9.]*'
      and (instr(new.guest_price, '.') = 0 or (instr(new.guest_price, '.') = length(new.guest_price) - 2 and substr(new.guest_price, 2) not glob '*.*.*'))
      and length(new.guest_price) <= 8 and cast(substr(new.guest_price, 2) as real) <= 1000
    then cast(round(cast(substr(new.guest_price, 2) as real) * 100) as integer) end
      else new.guest_cents end
  where event_uid = new.event_uid;
  update event_settings set sell_online = 0
  where event_uid = new.event_uid and sell_online = 1 and (access is not 'ticketed' or pay_at_door = 1 or (member_cents is null and guest_cents is null)
    or (coalesce(member_price, '') <> '' and coalesce(member_cents, 0) < 50) or (coalesce(guest_price, '') <> '' and coalesce(guest_cents, 0) < 50));
end;
