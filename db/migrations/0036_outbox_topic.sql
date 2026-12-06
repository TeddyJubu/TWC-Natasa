-- What a stored mail is about (audit A-06, task E-15a): `event:<uid>` on an event's change and cancel mails. A later
-- cancel or move retires that event's unsent mails, and a guest who withdraws retires hers (retireEmails in
-- src/server/outbox.ts), so a retry never sends old details after a cancel, or a call's link after she said no.
alter table outbox add column topic text check (topic is null or length(topic) between 1 and 200);
create index outbox_topic on outbox (topic, recipient) where topic is not null;
