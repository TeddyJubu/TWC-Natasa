-- The Monday email for the weekly Lexicon question (Nataša's spec §11, PLAN.md phase 2): one mail a week to each
-- approved member who has not answered, sent through the outbox under the topic 'weekly:<week>' by the server's sweep
-- (src/features/weekly/weekly-email.server.ts), only while the server setting WEEKLY_EMAIL is "on". A member who
-- switches it off on /account is a row here; deleting her account deletes it.

create table weekly_email_off (
  user_id text not null primary key references "user"(id) on delete cascade,
  at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Whatever moves her out of approved (an admin's decision, any path) drops her weekly mail still waiting: the outbox
-- worker sends a row without asking who she is now.
create trigger weekly_email_unapproved after update of status on profiles
when old.status = 'approved' and new.status is not 'approved'
begin
  delete from outbox where kind = 'email' and status = 'pending' and topic glob 'weekly:*'
    and recipient = (select lower(trim(email)) from "user" where id = new.id);
end;
