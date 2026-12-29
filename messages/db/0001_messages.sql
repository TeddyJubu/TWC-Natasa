-- Private messages between two members (docs/agents/messages.md). The service knows account ids, words and times, never a
-- name or an address. Every timestamp is written by the service from its own clock, so a test can move time.
-- Account ids are compared bytewise (COLLATE "C"): the pair in `conversations` is stored in one fixed order.

CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  a text COLLATE "C" NOT NULL,
  b text COLLATE "C" NOT NULL,
  opened_by text NOT NULL,
  -- The other one has begun it too, before a word was written: an empty conversation is shown only to who opened it.
  opened_both boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  -- The newest message's time, else when it was opened: the list's order.
  updated_at timestamptz NOT NULL,
  CONSTRAINT conversations_pair UNIQUE (a, b),
  CONSTRAINT conversations_order CHECK (a < b),
  CONSTRAINT conversations_opener CHECK (opened_by IN (a, b))
);
CREATE INDEX conversations_b ON conversations (b, a);

CREATE TABLE messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  sender text NOT NULL,
  -- A deleted message keeps its row and its place, with an empty body.
  body text NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  client_id uuid NOT NULL,
  created_at timestamptz NOT NULL,
  -- Sending is idempotent: the same key again is the same message.
  CONSTRAINT messages_client UNIQUE (conversation_id, sender, client_id),
  CONSTRAINT messages_deleted_empty CHECK (NOT deleted OR body = '')
);
CREATE INDEX messages_conversation ON messages (conversation_id, id);

-- `position` is the newest message id she has read. `shown` is the part of it the other member may be told: it stops
-- moving while either has blocked the other, so a read receipt never passes a block.
CREATE TABLE reads (
  conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  account text NOT NULL,
  position bigint NOT NULL DEFAULT 0,
  shown bigint NOT NULL DEFAULT 0,
  -- When `position` last moved forward: a notice is told again only after this passes its last telling.
  read_at timestamptz NOT NULL,
  PRIMARY KEY (conversation_id, account)
);

CREATE TABLE blocks (
  blocker text NOT NULL,
  blocked text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (blocker, blocked),
  CHECK (blocker <> blocked)
);
CREATE INDEX blocks_blocked ON blocks (blocked);

-- The accounts the site says may no longer write or be written to (PUT /internal/inactive replaces the whole list).
CREATE TABLE inactive (
  account text PRIMARY KEY
);

-- The rate limits are counted here, never in memory: many instances answer.
CREATE TABLE sends (
  account text NOT NULL,
  at timestamptz NOT NULL
);
CREATE INDEX sends_account ON sends (account, at);
CREATE TABLE opens (
  account text NOT NULL,
  at timestamptz NOT NULL
);
CREATE INDEX opens_account ON opens (account, at);

-- One notice per unread spell: told once, and again only after she has read.
CREATE TABLE notices_told (
  conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  account text NOT NULL,
  told_at timestamptz NOT NULL,
  PRIMARY KEY (conversation_id, account)
);

-- @socket.io/postgres-adapter's table for payloads too big for one NOTIFY.
CREATE TABLE socket_io_attachments (
  id bigserial PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  payload bytea
);
CREATE INDEX socket_io_attachments_created ON socket_io_attachments (created_at);
