# Messages: private messages between two members

These rules bind every change in this area exactly as AGENTS.md's do; AGENTS.md links here. A new rule for this area goes in this file.

## What it is, and why it is built so

- `/messages` is one-to-one messages between members. It is live (Socket.IO), and its store and sockets are a separate service, `messages/`, hosted on Vercel with its own Postgres (Neon). The site stays on its own server with SQLite: Vercel keeps no disk, and the site's database must not be reachable from outside.
- Socket.IO (MIT, with its own `@socket.io/postgres-adapter`) carries the live part, because it is established, Vercel documents it on Functions, and it brings no look of its own. Rocket.Chat, Mattermost, Zulip, Synapse, Tinode and Campfire are whole products for an always-on server with their own screens; Chatpack fitted technically but was five months old and `0.x`.
- Two members only. Groups are the rooms (`/rooms`).
- Off unless both `MESSAGES_URL` and `MESSAGES_SECRET` are set in the site's environment: no link, no button, no request, no CSP origin, and `/messages` is the not-found page.

## The boundary

- The service knows account ids, words and times. It never gets a name, an address, a photo or a plan; the page asks the site for those (`MessagesSite`, `src/features/messages/site.ts`).
- The site decides who may write to whom and says so in signed notes (`token.ts`): a member token (10 minutes), a grant to open one conversation (60 seconds), the site's own calls (60 seconds). The service decides nothing about membership and trusts no id a browser sends.
- Who: both must have the `directMessages` feature (Member and up; an admin with an approved membership or without), and to begin, the other is listed in the directory and hers to read (`readsMember`). A conversation once begun goes on after either leaves the directory, and stops when either is no longer an approved member with the feature (the site sends the service that list, `PUT /internal/inactive`).
- `wire.ts` is the one description of what is said. It imports nothing.

## The service's addresses

Browser, `Authorization: Bearer <member token>`, JSON, CORS for `ALLOWED_ORIGINS` only:

| Call | Answer |
| --- | --- |
| `GET /v1/conversations` | `{ conversations: Conversation[] }`, newest first; one with no message is shown only to who opened it |
| `POST /v1/conversations` `{ grant }` | `Conversation`; the same one every time for the same two; the grant's `sub` must be the token's |
| `GET /v1/conversations/:id/messages?before=&after=` | `MessagePage`, oldest first |
| `POST /v1/conversations/:id/messages` `{ clientId, body }` | `Message`; the same `clientId` (a uuid) again is the same message |
| `POST /v1/conversations/:id/read` `{ messageId }` | `{ myRead }`; only ever forward |
| `PUT` and `DELETE /v1/conversations/:id/block` | `Conversation` |
| `DELETE /v1/messages/:id` | `Message`, emptied for both; her own only |
| `GET /v1/unread` | `{ count }`: conversations with something unread |

Socket.IO at `/socket.io`, `transports: ["websocket"]`, `auth: { token }`. A member's sockets join the room `user:<id>`. The service closes a socket when its token runs out; the client reconnects with a fresh one. Events are `ServerEvents` and `ClientEvents`. Every write is a plain request; the socket only brings news, so with no socket the page still works by asking every 10 seconds.

The site's server, `Authorization: Bearer <site token>`:

| Call | Answer |
| --- | --- |
| `GET /internal/notices` | `{ notices: { id, to, from, conversationId }[] }`: unread for `NOTICE_AFTER_SECONDS`, not told since she last read, not blocked, not inactive |
| `POST /internal/notices/ack` `{ ids }` | `{ acked }` |
| `GET /internal/users?after=` | `{ ids, next }`, 500 a page |
| `PUT /internal/inactive` `{ ids }` | the whole list, replacing the last |
| `DELETE /internal/users/:id` | every conversation she was in, both sides' words |
| `GET /internal/messages/:id?reader=<account id>` | `Message`, only if `reader` received it (for a report) |

`GET /healthz` answers `{ ok: true }` after reading the database.

## Privacy

- No log line, error or email holds a message's words, a name or an address. A notice says who wrote and links to the conversation, never what she wrote.
- Admins can't read conversations and Eve has no operation on them. A member's report sends the one message she names, with her reason, to the team's contact inbox.
- Deleting an account erases her conversations at the service: at once when the service answers, and by an hourly comparison (`GET /internal/users`) when it didn't.

## Where the code is

- `src/features/messages/wire.ts`, `token.ts`, `site.ts`: the contract. A change here is a change for all three parts.
- `messages/`: the service. Its packages are the root `package.json`'s (one lockfile, one audit); `bun run messages:build` bundles it into Vercel's Build Output (`.vercel/output`), with the demo when built with it. `messages/test/service.ts` starts a real one on a PGlite database, for the unit tests and the browser tests.
- `src/features/messages/*.server.ts`, `fns.ts`, `site-client.ts`: the site's side.
- `src/features/messages/*.tsx`, `messages.css`, `use-*.ts`: the page, drawn from `@/ui` and given a `MessagesSite`; it imports nothing of the site's server, so the demo draws the very same page.
