-- (Number 0061 is the Captain's, after 0057–0060 (#197, #211, #195, #205); the loader refuses the gap until those land.)
-- The Lexicon's badges an admin awards (Nataša's spec "Member Card & Profile Design — The Lexicon", §7; task SYE-87):
-- Collaborator ("an Incubator pairing"), Host ("hosted or spoke at an event") and Wellness Champion ("6 wellness or
-- sports meetups"). The app records none of those facts (no Incubator pairings; Cal's host is the club's own account,
-- never a member; no attendance, and an event's category is free text), so an admin who knows awards the badge, through
-- setAwardedBadge (src/features/badges/badges.server.ts), which logs each change in audit_log. One row per member and
-- badge; her rows go with her account.
create table member_badges (
  user_id text not null references "user"(id) on delete cascade,
  badge text not null check (badge in ('collaborator', 'host', 'wellness_champion')),
  awarded_by text references "user"(id) on delete set null,
  awarded_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (user_id, badge)
);
