-- One admin's messages to Eve per UTC day (audit A-37, task E-13; owner's answer 2026-12-05: a daily cap per admin).
-- The cap is a server setting (EVE_DAILY_MESSAGES, default 100) read in src/features/eve/eve.server.ts, which counts a
-- message before it is sent on and gives the count back when Eve doesn't take it. Days older than 30 are dropped as
-- new ones are counted.
create table eve_usage (
  actor_id text not null,
  day text not null check (day glob '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  messages integer not null default 0 check (messages >= 0),
  primary key (actor_id, day)
);
