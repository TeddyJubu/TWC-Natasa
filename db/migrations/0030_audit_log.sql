-- The audit log (audit A-67, task S-16): one append-only record of what an admin (or the system) did, with open kinds,
-- written only by src/server/audit-log.ts. admin_actions (0007) stays as it is: widening its CHECK of six actions
-- would mean rebuilding it, so new commands log here instead. No foreign keys, as in admin_actions: a "set null" is an
-- update, which the triggers refuse, and a cascade would erase history, so a deleted account leaves its rows behind.
-- `detail` is JSON of ids and short facts, never a note's text, a message or an address.
create table audit_log (
  id integer primary key,
  at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  actor_id text check (actor_id is null or length(actor_id) <= 64),
  kind text not null check (length(kind) between 1 and 64 and kind not glob '*[^a-z0-9_.-]*' and substr(kind, 1, 1) glob '[a-z]'),
  subject_type text check (subject_type is null or (length(subject_type) between 1 and 32 and subject_type not glob '*[^a-z_]*')),
  subject_id text check (subject_id is null or length(subject_id) between 1 and 128),
  detail text not null default '{}' check (json_valid(detail) and json_type(detail) = 'object' and length(detail) <= 2000),
  check ((subject_type is null) = (subject_id is null))
);
create index audit_log_at on audit_log (at);
create index audit_log_subject on audit_log (subject_type, subject_id, at);

create trigger audit_log_no_update before update on audit_log
begin
  select raise(abort, 'audit_log is append-only');
end;

create trigger audit_log_no_delete before delete on audit_log
begin
  select raise(abort, 'audit_log is append-only');
end;
