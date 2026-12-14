-- Email automations (docs/agents/admin.md, "Email automations"): an admin draws a graph on /admin/automations (one
-- trigger, then emails, waits and yes/no conditions; src/features/automations/graph.ts), and each run walks it for one
-- approved member. New automations are drafts: nothing is sent until an admin switches one on.
create table automations (
  id text primary key check (length(id) between 1 and 64),
  name text not null check (length(trim(name)) between 1 and 80),
  status text not null default 'draft' check (status in ('draft', 'on', 'off')),
  -- The saved graph's one trigger (graph.ts's TRIGGERS), null while it has none or several; kept beside the graph so a
  -- trigger finds its automations without reading every graph.
  trigger_kind text check (trigger_kind is null or trigger_kind in ('member.approved', 'event.going', 'manual')),
  graph text not null check (json_valid(graph) and length(graph) <= 400000),
  -- The saved graph's version: every save adds one, with its row in automation_versions.
  version integer not null default 1 check (version >= 1),
  -- When an admin last switched it off, while it is off: switching it on again moves each waiting run's due time on by
  -- the time it was off, so a run picks up where it stood instead of sending a backlog at once.
  switched_off_at integer,
  -- When an admin last switched it on: a member whom the database's sign-up triggers approved before any code ran is
  -- started only by the automations already on at her approval (engine.server.ts, startIfNewlyApproved).
  switched_on_at integer,
  created_by text references "user"(id) on delete set null,
  created_at integer not null,
  updated_at integer not null
);
create index automations_trigger on automations (trigger_kind, status);

-- Every saved graph, so a run keeps the one it started on: editing a live automation never moves a run onto a graph it
-- didn't start in.
create table automation_versions (
  automation_id text not null references automations(id) on delete cascade,
  version integer not null check (version >= 1),
  graph text not null check (json_valid(graph) and length(graph) <= 400000),
  created_at integer not null,
  primary key (automation_id, version)
);

-- One member's walk through one version. `subject_ref` is what she was enrolled for, so she is enrolled at most once
-- per automation and subject: 'approved' for member.approved (once ever), the event's uid for event.going (once per
-- event), 'manual' for an admin's enrolment (once ever; to send again, duplicate the automation). `node_id` is the
-- node the run is at (a wait it holds on, or the trigger before its first step) while it waits; null once it ended.
-- Her runs go with her account (cascade), and with the automation.
create table automation_runs (
  id text primary key check (length(id) between 1 and 64),
  automation_id text not null references automations(id) on delete cascade,
  version integer not null,
  user_id text not null references "user"(id) on delete cascade,
  -- The trigger it started from (its version's), so an event's runs are found by the event's uid alone.
  trigger_kind text not null check (trigger_kind in ('member.approved', 'event.going', 'manual')),
  subject_ref text not null check (length(subject_ref) between 1 and 200),
  node_id text check (node_id is null or length(node_id) between 1 and 40),
  status text not null default 'waiting' check (status in ('waiting', 'done', 'stopped', 'failed')),
  due_at integer,
  started_at integer not null,
  updated_at integer not null,
  foreign key (automation_id, version) references automation_versions (automation_id, version) on delete cascade,
  check ((status = 'waiting') = (node_id is not null and due_at is not null))
);
create unique index automation_runs_once on automation_runs (automation_id, user_id, subject_ref);
create index automation_runs_due on automation_runs (status, due_at);
create index automation_runs_user on automation_runs (user_id);
create index automation_runs_subject on automation_runs (trigger_kind, subject_ref, status);
create index automation_runs_list on automation_runs (automation_id, started_at desc);

-- A run's history: what happened at each node, a fixed word, never an email's words.
create table automation_steps (
  id integer primary key,
  run_id text not null references automation_runs(id) on delete cascade,
  node_id text not null check (length(node_id) between 1 and 40),
  outcome text not null check (outcome in ('started', 'sent', 'skipped', 'waited', 'yes', 'no', 'done', 'stopped', 'failed')),
  at integer not null
);
create index automation_steps_run on automation_steps (run_id, id);
create index automation_steps_sent on automation_steps (outcome, run_id);
