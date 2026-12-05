-- Ceilings per target that neither the sender's address nor a restart can reset (audit A-05, task S-11): each wrong
-- PIN and each failed password sign-in is one row, counted over a window by src/server/ceilings.ts. `target` is a
-- SHA-256, never the address typed: a sign-in failure for an address nobody has must not store that address.
create table failed_attempts (
  kind text not null check (kind in ('pin', 'sign-in')),
  target text not null check (length(target) = 64 and target not glob '*[^0-9a-f]*'),
  at integer not null
);
create index failed_attempts_target on failed_attempts (kind, target, at);
-- The pruning of rows that have left their window reads by time alone.
create index failed_attempts_at on failed_attempts (kind, at);
