# Messages: private messages between two members

These rules bind every change in this area exactly as AGENTS.md's do; AGENTS.md links here. A new rule for this area goes in this file.

## What it is, and why it is built so

- `/messages` is one-to-one messages between members. It is live (Socket.IO), and its store and sockets are a separate service, `messages/`, with its own Postgres (Neon), hosted on Cloudflare (owner's answer, 2026-12-29) or on Vercel ("Where it runs"). The site stays on its own server with SQLite: neither host keeps a disk, and the site's database must not be reachable from outside.
- Socket.IO (MIT, with its own `@socket.io/postgres-adapter`) carries the live part, because it is established, it runs unchanged on Vercel's Functions and in a container, and it brings no look of its own. Rocket.Chat, Mattermost, Zulip, Synapse, Tinode and Campfire are whole products for an always-on server with their own screens; Chatpack fitted technically but was five months old and `0.x`.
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
| `GET /v1/conversations` | `{ conversations: Conversation[] }`, newest first; one with no message is shown only to who opened it (or to both, once both have) |
| `POST /v1/conversations` `{ grant }` | `Conversation`; the same one every time for the same two; the grant's `sub` must be the token's |
| `GET /v1/conversations/:id/messages?before=&after=` | `MessagePage`, oldest first |
| `POST /v1/conversations/:id/messages` `{ clientId, body }` | `Message`; the same `clientId` (a uuid) again is the same message |
| `POST /v1/conversations/:id/read` `{ messageId }` | `{ myRead }`; only ever forward |
| `PUT` and `DELETE /v1/conversations/:id/block` | `Conversation` |
| `DELETE /v1/messages/:id` | `Message`, emptied for both; her own only |
| `GET /v1/unread` | `{ count }`: conversations with something unread |

Socket.IO at `/socket.io`, `transports: ["websocket"]`, `auth: { token }`. A member's sockets join the room `user:<id>`. The service closes a socket when its token runs out; the client reconnects with a fresh one. Events are `ServerEvents` and `ClientEvents`. Every write is a plain request; the socket only brings news, so with no socket the page still works by asking every 10 seconds; with one it still asks once a minute, since a socket can, very rarely, miss an event.

The site's server, `Authorization: Bearer <site token>`:

| Call | Answer |
| --- | --- |
| `GET /internal/notices` | `{ notices: { id, to, from, conversationId }[] }`: unread for `NOTICE_AFTER_SECONDS`, not told since she last read, not blocked, not inactive |
| `POST /internal/notices/ack` `{ ids }` | `{ acked }` |
| `GET /internal/users?after=` | `{ ids, next }`, 500 a page |
| `PUT /internal/inactive` `{ ids }` | the whole list, replacing the last |
| `DELETE /internal/users/:id` | every conversation she was in, both sides' words |
| `GET /internal/messages/:id?reader=<account id>` | `Message`, only if `reader` received it (for a report) |

`GET /healthz` answers `{ ok: true }` after reading the database; asked together, they are one read. Per member and instance, in memory (`messages/src/limits.ts`): 300 requests and 120 typing signals a minute, 20 sockets; past them 429 `RATE_LIMITED`, or a refused handshake.

## Privacy

- No log line, error or email holds a message's words, a name or an address. A notice says who wrote and links to the conversation, never what she wrote.
- Admins can't read conversations and Eve has no operation on them. A member's report sends the one message she names, with her reason, to the team's contact inbox.
- Deleting an account erases her conversations at the service: at once when the service answers, and by an hourly comparison (`GET /internal/users`) when it didn't.

## Where the code is

- `src/features/messages/wire.ts`, `token.ts`, `site.ts`: the contract. A change here is a change for all three parts.
- `messages/`: the service. Its packages are the root `package.json`'s (one lockfile, one audit); `bun run messages:build` bundles it into Vercel's Build Output (`.vercel/output`), with the demo when built with it; `node messages/build.mjs container` writes the same service and demo for the container's image (`.cloudflare/container`). `messages/api/server.ts` is Vercel's entry and `messages/api/container.ts` the container's. `messages/test/service.ts` starts a real one on a PGlite database, for the unit tests and the browser tests.
- `src/features/messages/*.server.ts`, `fns.ts`, `site-client.ts`: the site's side.
- `src/features/messages/*.tsx`, `messages.css`, `use-*.ts`: the page, drawn from `@/ui` and given a `MessagesSite`; it imports nothing of the site's server, so the demo draws the very same page.

## Where it runs

One service, two hosts; nothing in `messages/src/` asks which. The browser and the site know it only by `MESSAGES_URL`.

- **Cloudflare** (`messages/cloudflare/`): the Worker `twc-messages` (`worker.ts`) passes every request and socket to one Durable Object, `main`, which runs one container (`front.ts`, tested in `messages/test/front.test.ts` with no Cloudflare). One container on purpose: it holds every socket, so everyone hears each other without a hop, and the Postgres adapter stays for the seconds in which two overlap and for a second host on the same database.
- It is the smallest size (`lite`: 1/16 of a processor, 256 MB; the service uses about 20 MB when quiet). A send's time is its trips to the database, not the processor: the object was placed in Chicago and the database is in Virginia, 25 ms a trip, so a statement added to `sendMessage` costs every member that. The members' own database belongs in Neon's Ohio region, the nearest to it. `locationHint` is a hint and counts only when the object is first made.
- Its address is `https://messages.thewomenscollective.club` (owner's answer, 2026-12-29), written in `wrangler.jsonc`. The demo answers there until the members' service takes it over: `MESSAGES_URL` is that address only from then on, never while the demo has it. The Worker answers plain http with a 308 to https (`overHttps`).
- It sleeps after 10 minutes with no request and no socket, and the first request then waits about 7 seconds. The site's worker asks every minute, so with the site connected it does not sleep. A container that does not answer is a 503 `FAILED` with `Retry-After`; the front never sends a request twice (a send's `clientId` makes the page's own retry safe).
- **A new version does not replace a running container by itself.** The front keeps a stamp of the image and settings a container was started with; when a deploy's differ it asks the old one to finish (SIGTERM, up to 10 seconds, then it is ended) and starts the new one. Requests wait meanwhile and sockets reconnect. A changed secret does the same. Cloudflare lets a busy object keep its old code for up to 5 minutes after a deploy, so look at the live page after that, not at once.
- `DB_POOL_MAX` (1 to 20, default 2) is the instance's query connections: the image sets 6, since one instance answers everyone; Vercel starts many and keeps 2. `DB_IDLE_SECONDS` (5 to 600, default 5) is how long a quiet one is kept: the image sets 240, since a new connection from Chicago costs a message 0.4 seconds; Vercel's many instances must give theirs back.
- Deploy: `bun run messages:demo` first when the demo page or anything it draws changed (the build takes `messages/demo/dist` as it finds it, and an old one went live once), then `node messages/build.mjs container`, then `bunx wrangler@4.177.0 deploy --config messages/cloudflare/wrangler.jsonc` with Docker running. The secrets `DATABASE_URL` and `MESSAGES_SECRET` are set once with `wrangler secret put`; `DATABASE_URL_UNPOOLED`, where the database has a pooled address, the same way. `DEMO=on` in `wrangler.jsonc` is the demo's: the service that holds members' real messages is deployed without it and with `ALLOWED_ORIGINS` naming the site.
- **Vercel**: `messages/build.mjs` alone, as before. Its Functions close every socket after about five minutes, which the page takes as normal; Cloudflare has no such limit.

## The site's side

Written with the site's code (`src/features/messages/`, task: private messages, 2026-12-28). Each rule below holds in a test beside the code.

- **On and off.** Messages are on only while `MESSAGES_URL` (an https origin, no path) and `MESSAGES_SECRET` (32 characters or more) are both set (`messagesOn()`, read at each call; `checkProductionEnv` refuses one without the other, a path, plain http or a short secret, so production never starts half-set). Off, the nav has no link, `/messages` is the not-found page, every function answers 404 and the worker never starts; nothing else on the site changes. Both settings are in the README's and `docs/LAUNCH.md`'s tables (the tests read them from the code).
- **Who may.** The feature `directMessages` (`plans.ts`, from Member: the owner asked for messages for the members on 2026-12-28; leaving Guests out follows the chat rooms; asked on 2026-12-29, the owner left it so), through `requireFeature`: an admin always passes, a Guest gets `TIER_LOCKED` ("Messages come with Member. Become a Member."), a pending or declined account is refused ("Members only.") and a visitor is signed out (401). The viewer read carries `messages: true` only while on and she may, and `locked.directMessages` only while on; `/messages` is the not-found page unless it has one of them, so a pending account and "off" look the same. The nav's "Messages" link, its unread count and the profile's "Send a message" (`/messages?to=<catalogue number>`, another member's profile only) read that one flag.
- **The route.** `/messages` has `c` (a conversation id) and `to` (a catalogue number) in its search, each `undefined` when bad (A-43), `noindex`, and the page's waiting and locked states are the rooms'. The page is `MessagesPage({ site, open, to, onOpen })`, given `siteMessages` (`site-client.ts`), so it never imports the server. The count in the nav is its own query (`messagesUnreadQuery`, once a minute, a 2 s limit on the server, no badge when the service is silent); the viewer read never calls the service.
- **Every call to the service** goes through `service.server.ts`: the token is signed for that call, the answer has 5 seconds (`SERVICE_TIMEOUT_MS`), a write is never retried, redirects are refused, and a timeout, no answer or a 5xx is `HttpError` 503 `UNAVAILABLE` with the words "Messages aren’t available right now. Please try again in a moment." (`canRetry()` accepts it). One log line per failure: method, the first two path parts and a status or `timeout`/`no answer`; never an id, a word or the secret.
- **`people` is not a directory.** It names only ids she already shares a conversation with (the service's list, kept 30 s; asked about an id not in it, it is read again at once the first time and then at most every 3 s, the question waiting for that read, so someone new who writes is never shown as gone); a stranger is `{ name: "A member", gone: true }` whatever exists, a deleted account is "A former member", an inactive one keeps her name but no image or link. Names, areas, images and a profile link come from the feed's author rule (`avatarRule`, the link only when she is listed and reachable), so a hidden member stays hidden. `search` finds members she may write to by the directory's own rules, at most 20; `grant` signs the 60 s `open` note only after the same check (not herself, not a pending or declined account, not one she can't reach). Limits per member: search 60 a minute, grant 30 a minute, report 5 in 10 minutes.
- **A report** files one inbox row (kind `contact`, topic "Reported message": no migration) with the reason and the one message the service gives back for her as the reader, and rings the admins with an email and bell that say only that a report is waiting at /admin/inbox. Eve gets such a row without its words or the reason (`inboxForEve`, `src/features/contact/inbox-kinds.ts`), since they would go to her model's provider, and can't draft its answer. Known limit: the row keeps the writer's name and the reported words after her account is erased; the team deletes it when it has dealt with it.
- **The worker** (`sync.server.ts`, started from `src/server.ts` only while on; one run at a time, an unref'd timer, one log line of a status on failure). Each minute: the list of inactive ids (a pending, declined or removed account) goes to `PUT /internal/inactive` when it changed since the last, then the notices are read, each told as `message.received` and acked. Every hour (the first an hour after start): the service's ids are compared with the accounts here and each id with none is `DELETE`d. Two rails keep a wrong database from emptying the service: the comparison is refused when this database has no accounts, and skipped with a log line when more than 20 % of the service's ids, and more than 5, would go. Deleting an account (`afterAccountDelete`, `removeMember`) asks the service at once, after the commit and best effort: the hour's comparison is the net.
- **`message.received`** (group Messages, "Someone wrote to you"; bell "A member sent you a message.", link /messages) is **not `new`**: the owner setting `MESSAGES_URL`/`MESSAGES_SECRET` is its switch, and a `new` kind sends nothing until `NOTIFY_NEW=on` while the worker acks the notice, so the message would be lost for good (as `zoom.decided` and `automation.email`). Her group choice (now, daily summary or off) is honoured. Its topic is `message:<conversation id>:<writer id>`: one unread row per conversation and writer, and `erasePerson` takes a writer's with her account. The email names the writer's first name and says what she wrote is not in it. The notice's retry window is 90 s, so a lost ack gives at most one more mail a minute later, not a loop.
- **The security headers.** While on, `connect-src` also names the service's https and wss origins, on every page, not the signed-in ones only: a sign-in is a client-side move that keeps the first page's policy, so a signed-in-only list would block the socket for anyone who signed in on this tab. Off, the policy is what it was.
- **Eve.** Nothing reads a conversation: no admin function does (`coverage.test.ts` holds the list), so Eve has no operation on them.
- **A block is not hidden from a determined reader.** The blocked member is told only "You can’t write to … right now", the words for anyone who has left; but the other's name and profile link are still there, which a departed member's are not, so she can guess. Hiding it would mean pretending to send her words.

## The page's own rules

`messages-controller.ts`, each held by a test beside it.

- **Nothing is skipped.** A message that arrives alone (an event, the answer to a send) says nothing of those before it, so only a page read from the service moves a conversation's `synced`. Catching up reads the newest page and goes back until it meets `synced`; after a reconnect it goes back over all she has loaded, which also brings what was deleted meanwhile. A catch-up that gets no answer is asked again after 5 seconds, not left to the next minute: a connection just back is a shaky one. An event that comes while a list or a page is on its way is kept.
- **Her words are never dropped quietly.** The session has one controller (`controllerFor`): leaving the page stops its socket and timers, not the sending, and what failed is there with Try again when she comes back. What failed goes before anything she writes after it. Closing the tab loses what was not sent, as it does a draft.
- **A sign-out ends it**, in any tab: the socket closes and an answer still on its way is never put back in the cache.
