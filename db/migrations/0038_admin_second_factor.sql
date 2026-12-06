-- A second factor for admin accounts (audit A-23, task S-13): Better Auth's two-factor plugin (TOTP and backup codes)
-- and the mark on a session that it was made by passing one. An admin's session without the mark, or older than the
-- admin limit, is not an admin's (sessionActor in src/server/guard.ts). The secret and the backup codes are stored
-- encrypted with BETTER_AUTH_SECRET by the plugin.
alter table "user" add column twoFactorEnabled integer not null default 0 check (twoFactorEnabled in (0, 1));
alter table session add column secondFactor integer not null default 0 check (secondFactor in (0, 1));
create table twoFactor (
  id text primary key,
  secret text not null,
  backupCodes text not null,
  userId text not null references "user"(id) on delete cascade,
  verified integer not null default 1 check (verified in (0, 1)),
  failedVerificationCount integer not null default 0,
  lockedUntil date
);
-- One factor per account: two enrollments racing would leave which secret counts to chance.
create unique index twoFactor_userId on twoFactor (userId);
create index twoFactor_secret on twoFactor (secret);
