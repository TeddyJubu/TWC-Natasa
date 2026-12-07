# The Lexicon's AI parts: Help me write it and the You both summary (design and threat model)

SYE-94, 2026-12-07. Nataša's Lexicon spec §10.4 ("An optional 'Help me write it' button: an AI helper turns a few rough
notes into her business description and story. She edits and approves the result.") and §11.10 ("AI parts ('Help me
write it' and the 'You both' summary): build with the AI SDK, following ai-sdk.dev/docs"). Ruling R7 left both out of
phase 1. This builds them complete and switched off, the way membership payments were: with the switch off, nothing
calls a model, the buttons don't render and You both stays today's deterministic line.

## The switch

| Env (server only, never in the repo) | Meaning |
| --- | --- |
| `AI_HELPER` | `true` turns both parts on. Anything else, or unset, is off |
| `ANTHROPIC_API_KEY` | The provider key. Without it the parts stay off, even with `AI_HELPER=true` (a startup warning says so in production) |
| `AI_HELPER_MODEL` | Optional model id; default `claude-haiku-5-5` |

`src/server/ai.ts` is the only module that reads them and the only one that imports the AI SDK (`ai` 7.1.1 and
`@ai-sdk/anthropic` 4.0.115, exact pins, sharing the app's zod). It lazy-imports both, so they load only on the server
and only when a call is made; no page's JavaScript carries them, and the browser never talks to a model.

## Help me write it (§10.4)

- **Where:** on /account's Lexicon editor, beside "What do you do, in one line?" (`what_i_do`, 160 characters) and "How
  your business started, in 3 sentences" (`business_story`, 600 characters), the spec's "business description and story";
  and beside her bio in /account's "In your words" card (`bio`, 400 characters, the Captain's ruling 2026-12-07). Nothing
  else gets it.
- **Flow:** she opens the dialog and writes a few words (up to 500 characters; the field's current text is offered as a
  start). `POST /api/lexicon/help` returns a draft cut to that field's limit, which she edits in the dialog. "Use this
  draft" puts it into the field. Nothing is saved until she presses the editor's or the profile's own Save, so the model never saves anything.
- **Who:** `requireFeature(helpMeWrite)` (Member and up; Guest is locked, as her tabs are), with the switch on (404 off).
- **Limits:** `LIMITS.aiDraftsPerDay`: Member 5, Business 10, Guest 0, admins unlimited, counted over the last 24 hours
  from `audit_log` rows of kind `ai.draft`, which are written before the call. A failed call still counts: a call that
  timed out may still have been billed. On top of that, `rateLimit(10, 10 min)` per member.
- **Route:** a body-taking server route, in `API_ROUTES`. Content-Length is checked before the body is read (4 KB), then
  the member and her allowance, then the JSON.

## The You both summary (§11.10)

- **What:** one warm sentence written from the facts the deterministic match already found (`youBoth()` in
  lexicon.server.ts, e.g. "grew up in Serbia", "love Café Grumpy"), shown in place of the deterministic line.
- **When:** only when the switch is on, the reader may read the directory, and there are at least two shared facts. One
  fact reads fine as the deterministic line, and isn't worth a call.
- **Cache:** `you_both_summaries` (migration 0063) keeps one row per (reader, owner): the
  sentence and a SHA-256 of the facts it was written from. The profile read returns the cached sentence when the hash
  still matches, so a cached pair costs no call and no wait. Any change to either profile that changes the facts changes
  the hash, so a stale sentence is never shown. A change that leaves the facts as they were keeps the sentence, which is
  still true. Both ids cascade from their accounts, so erasure removes the rows.
- **Miss:** the page draws the deterministic line at once. When the profile says a summary can be asked for
  (`youBothAsk`), the page asks `youBothSummaryFn`. That function recomputes the facts on the server, calls the model
  with a 6-second timeout, checks the answer, stores it and returns it, and the line is swapped in. On any failure,
  timeout, empty or rejected answer, or spent allowance, it returns null and the deterministic line stays.
- **Limits:** `LIMITS.aiSummariesPerDay`: Member 10, Business 20 (new pairs a day, since a cached pair costs nothing), plus
  `rateLimit(30, 10 min)` per member. Rows of kind `ai.you_both` count them.

## What goes to the model

| Part | Sent | Never sent |
| --- | --- | --- |
| Help me write it | A fixed instruction; the field's question and length; her own notes | Her name, email, any other answer, anyone else's data |
| You both summary | A fixed instruction; the shared facts as lines, e.g. "grew up in Serbia". Every fact is from a tab of the owner this reader may already see, matched against the reader's own answers | Either name, email, phone or address; a hidden tab's or a tab out of this reader's sight; free-text answers (only matched structured answers have a `both` phrase) |

The server picks every input. The browser sends only a slug (summary) or a prompt id and notes (draft).

## Output handling

`plainText()` in `src/server/ai.ts` cleans every answer: it strips control characters, HTML tags and markdown marks, and
cuts the text on a word boundary to the field's limit (one line for `what_i_do` and the summary). A summary must also
start with "You both" and be at most 200 characters, or it is dropped. React draws every result as text, never as
HTML. A draft is only text in a textarea until she saves it, and then `checkAnswer` validates it like anything she types.

## Threat model

| Threat | What stops it | Proof |
| --- | --- | --- |
| A model call while the parts are off | `aiModel()` returns null unless `AI_HELPER=true` and a key is set. The route answers 404, the profile asks for nothing, and the editor gets no `helper` | `ai.test.ts` › "is off unless AI_HELPER is true and a key is set"; `lexicon-ai.test.ts` › "off: no button, no summary, the route 404s, the model is never called" |
| A prompt injection in another member's answer makes the model print data that isn't shown to this reader | Only facts already visible to this reader are sent, so the model has nothing else to give away. The answer is also capped and must start with "You both" | `lexicon-ai.test.ts` › "sends only the shared, visible facts: no hidden tab, no name, no email" |
| Prompt injection in her own notes | The notes are only hers, and the draft only comes back to her. She reads and edits it, and the save path validates it | `lexicon-ai.test.ts` › "a draft is plain text cut to the field's limit and is not saved" |
| HTML or script in a model answer | `plainText` strips tags, and React escapes text anyway | `ai.test.ts` › "plainText strips tags, markdown and control characters and cuts on a word" |
| Runaway cost from one account | A daily allowance per tier counted in SQLite (it survives a restart), a per-member rate limit, a capped `maxOutputTokens`, no retries, timeouts | `lexicon-ai.test.ts` › "counts every call against the daily allowance, failures too"; › "rate limit" |
| Cross-site POST | The route is in `API_ROUTES`, and the CSRF check covers every POST | `security-headers.test.ts` (CSRF list); `test-built` case |
| Oversized body | Content-Length over 4 KB, or missing, is refused before the body is read; the edge's 1 MB limit stays as the ceiling | `lexicon-ai.test.ts` › "refuses a body over the limit or of unknown size, unread" |
| A guest or signed-out caller | `requireFeature(helpMeWrite)` (401 or 403 TIER_LOCKED); the summary needs `readsDirectory` | `lexicon-ai.test.ts`; `policy.test.ts` |
| A stale summary shows facts that are no longer shared | The cache is keyed by the facts' hash | `lexicon-ai.test.ts` › "a cached summary lasts while the facts do, and is rewritten when they change" |
| Erasure leaves generated text about her | Both ids cascade from `user`. Audit rows hold no text | `lexicon-ai.test.ts` › "erasure removes her summaries, as reader and as owner" |
| A provider error leaks a member's text into the logs | A failure logs one line, `[ai] call failed` with the error's name and status, never the message or the prompt | `ai.test.ts` › "logs a failure without its message" |
| Members' words reach a processor that the privacy policy doesn't name | Nothing is sent while \`AI_HELPER\` is off. When it is on, Anthropic receives a member's own notes, sent at her request, and, for each You both sentence, the shared facts drawn from two members' answers. The profile's owner isn't asked; only facts her tab settings already show that reader are sent, never a name or contact detail. \`docs/LEGAL-PAGES-REQUIRED.md\` lists it under Anthropic, and the policy must name it before launch. Whether a member can opt out of summaries is the owner's call | \`lexicon-ai.test.ts\` › "sends only the shared, visible facts: no hidden tab, no name, no email"; › "off: … the model is never called" |
| CI calls a provider | Tests mock `aiModel()` with `MockLanguageModelV4` from `ai/test`, and CI has no key | All AI tests |

## Cost

Claude Haiku 5.5 is $0.10 per million input tokens and $0.50 per million output tokens (Anthropic's price list, 2026-12-07).
A draft is about 400 tokens in and 250 out, roughly $0.000165. A summary is about 300 in and 60 out, roughly $0.00006.

At the limits, every member using every call every day for 30 days:

| 100 members, all on | Drafts | Summaries | A month |
| --- | --- | --- | --- |
| Member (5 + 10 a day) | 15,000 → $2.48 | 30,000 → $1.80 | **$4.28** |
| Business (10 + 20 a day) | 30,000 → $4.95 | 60,000 → $3.60 | **$8.55** |

Real use is far lower: drafts are occasional, and a cached pair costs nothing until its facts change.

## Not built

- Streaming the draft: it is at most 600 characters, so one answer is enough.
- A switch per part: one `AI_HELPER` turns both on.
