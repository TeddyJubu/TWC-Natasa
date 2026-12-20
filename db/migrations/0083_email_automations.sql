-- migrate: foreign_keys off
-- Email-triggered automations: an automation can start when a new email arrives at one of the club's addresses (once
-- per conversation), reply to it in the thread, ask about the sender's address, and wait for their reply. SQLite can't
-- change a check constraint, so automations, automation_runs and automation_steps are rebuilt with the new trigger,
-- columns and outcomes allowed; every row is kept as it was. The outbox gains an optional From address, so a reply
-- goes out from the club address the message came to.
alter table outbox add column from_addr text check (from_addr is null or length(from_addr) between 3 and 254);

create table automations_new (
  id text primary key check (length(id) between 1 and 64),
  name text not null check (length(trim(name)) between 1 and 80),
  status text not null default 'draft' check (status in ('draft', 'on', 'off')),
  trigger_kind text check (trigger_kind is null or trigger_kind in ('member.approved', 'event.going', 'manual', 'email.received')),
  graph text not null check (json_valid(graph) and length(graph) <= 400000),
  version integer not null default 1 check (version >= 1),
  switched_off_at integer,
  switched_on_at integer,
  created_by text references "user"(id) on delete set null,
  created_at integer not null,
  updated_at integer not null
);
insert into automations_new (id, name, status, trigger_kind, graph, version, switched_off_at, switched_on_at, created_by, created_at, updated_at)
  select id, name, status, trigger_kind, graph, version, switched_off_at, switched_on_at, created_by, created_at, updated_at from automations;
drop table automations;
alter table automations_new rename to automations;
create index automations_trigger on automations (trigger_kind, status);

-- `user_id` is null for an email.received run (it is for a sender, not a member), and the run carries their address,
-- Gmail's conversation id and the latest incoming message's Gmail id. `arrived` is 1 only when a reply woke a run at
-- the next step: the worker then enters that step as freshly arrived (so a wait there starts its clock).
create table automation_runs_new (
  id text primary key check (length(id) between 1 and 64),
  automation_id text not null references automations(id) on delete cascade,
  version integer not null,
  user_id text references "user"(id) on delete cascade,
  trigger_kind text not null check (trigger_kind in ('member.approved', 'event.going', 'manual', 'email.received')),
  subject_ref text not null check (length(subject_ref) between 1 and 200),
  email text check (email is null or length(email) between 3 and 254),
  thread_id text check (thread_id is null or length(thread_id) between 1 and 64),
  mail_id text check (mail_id is null or length(mail_id) between 1 and 64),
  node_id text check (node_id is null or length(node_id) between 1 and 40),
  status text not null default 'waiting' check (status in ('waiting', 'done', 'stopped', 'failed')),
  due_at integer,
  started_at integer not null,
  updated_at integer not null,
  arrived integer not null default 0 check (arrived in (0, 1)),
  foreign key (automation_id, version) references automation_versions (automation_id, version) on delete cascade,
  check ((status = 'waiting') = (node_id is not null and due_at is not null)),
  check ((trigger_kind = 'email.received' and user_id is null and email is not null and thread_id is not null and mail_id is not null)
      or (trigger_kind <> 'email.received' and user_id is not null and email is null and thread_id is null and mail_id is null))
);
insert into automation_runs_new (id, automation_id, version, user_id, trigger_kind, subject_ref, email, thread_id, mail_id, node_id, status, due_at, started_at, updated_at, arrived)
  select id, automation_id, version, user_id, trigger_kind, subject_ref, null, null, null, node_id, status, due_at, started_at, updated_at, 0 from automation_runs;
drop table automation_runs;
alter table automation_runs_new rename to automation_runs;
create unique index automation_runs_once on automation_runs (automation_id, user_id, subject_ref);
create unique index automation_runs_mail_once on automation_runs (automation_id, subject_ref) where trigger_kind = 'email.received';
create index automation_runs_due on automation_runs (status, due_at);
create index automation_runs_user on automation_runs (user_id);
create index automation_runs_subject on automation_runs (trigger_kind, subject_ref, status);
create index automation_runs_list on automation_runs (automation_id, started_at desc);
create index automation_runs_thread on automation_runs (thread_id, status) where thread_id is not null;

create table automation_steps_new (
  id integer primary key,
  run_id text not null references automation_runs(id) on delete cascade,
  node_id text not null check (length(node_id) between 1 and 40),
  outcome text not null check (outcome in ('started', 'sent', 'skipped', 'waited', 'yes', 'no', 'done', 'stopped', 'failed', 'replied', 'no_reply')),
  at integer not null
);
insert into automation_steps_new (id, run_id, node_id, outcome, at)
  select id, run_id, node_id, outcome, at from automation_steps;
drop table automation_steps;
alter table automation_steps_new rename to automation_steps;
create index automation_steps_run on automation_steps (run_id, id);
create index automation_steps_sent on automation_steps (outcome, run_id);
