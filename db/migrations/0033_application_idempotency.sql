-- One application per send (audit A-26, task M-6). The /join form mints one key per draft and sends it as the
-- Idempotency-Key header with every attempt, Retry included; the server stores it here, and a post whose key is
-- already stored is answered as the first one was (204) without storing a second row or sending its emails again.
-- Unique, so two attempts that race both see one row. Null for imported and seeded rows, for every row from before
-- this migration, and for a post without the header (a tab opened before the deploy); SQLite's unique index lets
-- any number of nulls through. An older build after a rollback never writes the column and never reads it.
alter table applications add column idempotency_key text;
create unique index applications_idempotency_key on applications (idempotency_key);
