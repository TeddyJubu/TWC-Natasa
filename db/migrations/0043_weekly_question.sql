-- (Numbered 0043 while it sits on #155; it becomes 0044 once the events migration 0043 is on main.)
-- The weekly Lexicon question (Nataša's spec "Member Card & Profile Design — The Lexicon", §5.3 and §11; task SYE-55):
-- an admin sets one question for a week, starting Monday in New York, and each member answers it once, in one tap
-- (the admin's choices) or a short line. Her answer shows on her profile and in the feed under the visibility she
-- set for the question's tab (src/features/weekly/weekly.server.ts); this file keeps integrity.

create table weekly_questions (
  -- The week's Monday, YYYY-MM-DD.
  week text not null primary key
    check (week glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' and date(week) = week and strftime('%w', week) = '1'),
  question text not null check (length(trim(question)) between 1 and 160 and instr(question, char(10)) = 0),
  -- The profile tab whose visibility her answer follows (never "This month", which holds her RSVPs).
  tab text not null default 'fun' check (tab in ('story', 'business', 'looking', 'favorites', 'fun')),
  -- Up to four one-tap answers; none = a short line of her own.
  choices text not null default '[]'
    check (json_valid(choices) and json_type(choices) = 'array' and json_array_length(choices) <= 4),
  set_by text references "user"(id) on delete set null,
  -- Also the question's revision: an answer sent against older wording is refused.
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- One answer per member per week; deleting the week or her account deletes it.
create table weekly_answers (
  week text not null references weekly_questions (week) on delete cascade,
  user_id text not null references "user"(id) on delete cascade,
  answer text not null check (length(trim(answer)) between 1 and 160 and instr(answer, char(10)) = 0),
  answered_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (week, user_id)
);
create index weekly_answers_user on weekly_answers (user_id, week);
