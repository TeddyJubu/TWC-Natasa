-- Where people RSVP when it isn't here: a Partiful or Luma page, and Luma's event id for its form on our page.
-- No link means our own RSVP. The hosts are checked in the code (outsideLink), which is also what reads it back.
alter table event_settings add column rsvp_url text
  check (rsvp_url is null or (rsvp_url like 'https://%' and length(rsvp_url) <= 500));
alter table event_settings add column luma_id text
  check (luma_id is null or (rsvp_url is not null and luma_id glob 'evt-?*' and substr(luma_id, 5) not glob '*[^A-Za-z0-9]*' and length(luma_id) <= 64));
