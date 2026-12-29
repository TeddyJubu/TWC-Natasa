# Legal pages: removed for now, required before launch

**Decision (user, 2026-11-11):** `/privacy`, `/terms` and `/code-of-conduct` are removed until they are written for
real. The routes are gone (all three 404), and nothing on the site links them: not the footer, the nav, the FAQ, the
contact and partnership consent sentences, `/fellowship`, `/contact`, `llms.txt`, `llms-full.txt`, `INDEXED` or the
sitemap.

**One narrow page is live (owner's decision, 2026-12-08, SYE-102):** `/google-data` states what admin Mail does with
the club's Gmail data, for the Google consent screen's privacy-policy URL. It says it is not the site's privacy
policy, and it does not replace one: the privacy policy below must still cover admin Mail (the Gmail headers kept,
the replies sent through Cloudflare Email Sending) and may then link or absorb `/google-data`. Its facts are held to
the code by `src/features/google-data/facts.test.ts`.

**They are required before the public launch** (`docs/LAUNCH.md`, "Before step 1"). The PIN does not come off
without them.

## Why they are required

- **Privacy policy (legally required).** The site collects personal data from applicants, members and anyone who
  writes in: names, email addresses, phone numbers, neighborhoods, businesses, portraits, application answers,
  contact and partnership messages, custom-form answers, Spotlight and review answers, newsfeed posts and photos,
  and the client IP (used in memory for rate limits). It shares data with, or exposes visitors to:
  - **Beehiiv** — newsletter subscriptions, only on an explicit opt-in (`queueSubscription()`).
  - **Cloudflare** — all traffic passes through it (it sees IP addresses), and **Cloudflare Email Sending** sends
    every email (verification, password reset, thank-yous, welcome, admin alerts).
  - **Google sign-in** — when `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` are set.
  - **OpenFreeMap** — the `/account` map and the members' `/directory` map load tiles from `tiles.openfreemap.org`, which sees the
    member's IP.
  - The VPS host (the database and uploads live on it) and the Better Auth session cookie.
  - **Fireworks AI** — runs the model behind Eve, the admin assistant (DeepSeek V4.1 Flash 1214, an open model; owner,
    2026-12-25, in place of Anthropic): what an admin asks and the club records Eve reads to answer (members' names,
    addresses, applications and the like) go to Fireworks' API, not to DeepSeek. The policy must name Fireworks. The
    intended behaviour (audit A-37): Eve requests deletion of its copy of a conversation when it ends, a day after its
    last message, and the app ends any conversation 30 days old. Whether the server's store actually deletes is
    checked after deploy (README "Limits and retention"); confirm it before the policy states it as fact. Fireworks
    says it doesn't log or store prompts or answers for open models unless the customer opts in (docs.fireworks.ai,
    data handling, read 2026-12-25); it doesn't say there where its default endpoint runs, and offers a US-only one.
    Fireworks also receives each event flyer an admin attaches in Eve's chat as an "Event flyer" (the picture itself,
    read twice by the model to fill in a draft event; owner, 2026-12-28): no other picture an admin attaches (a member's
    photo, an event cover, a neighborhood logo) is ever sent to it. A flyer may carry a venue's address and a host's name.
  - **Anthropic** — the Lexicon's AI parts (SYE-94, `docs/superpowers/specs/2026-12-07-lexicon-ai-design.md`) send members' own words to
    Anthropic, but only while the server's `AI_HELPER` is on (off, nothing is sent): "Help me write it" sends the
    notes a member typed for her own draft, at her request; each "You both" sentence sends the facts two members share
    (e.g. "grew up in Serbia"), drawn from both members' Lexicon answers. The profile's owner isn't asked, though only
    facts her tab settings already show that reader are sent. No name, email, phone or address is sent. The policy
    must name this before launch; whether a member can opt her answers out of summaries is the owner's call.
    That they go to Anthropic and nowhere else is held in code: with `AI_HELPER` on, a production start refuses an
    `ANTHROPIC_BASE_URL` other than Anthropic's own API (`checkProductionEnv`, `src/server/secret.ts`).
  - **Stripe** — once the server's `PAYMENTS_ENABLED` is on (`docs/STRIPE-SETUP.md`; off, nothing reaches Stripe).
    Membership payments: the card a member saves on `/join`'s last step or `/account/billing`, her subscription,
    invoices, refunds and the portal live at Stripe, which holds her name, email and card; the site keeps Stripe's ids,
    the plan and the amounts. What happens to her Customer at Stripe when she deletes her account is the owner's
    decision 15 in the payments design; until it is made the policy must not promise deletion there. Event tickets: a
    buyer, member or not, pays on Stripe's Checkout; the site keeps her name and email on the ticket for the event and
    drops them 30 days after it ends (`TICKET_KEEP_DAYS`, `src/features/tickets/sweep.server.ts`), keeping only the
    amount, status and Stripe's ids for the accounts; deleting her account drops them at once.
  - **Luma** — an event whose RSVP is on Luma shows Luma's own form in a frame on the event page, only after she taps
    for it; Luma then sees her IP address and what she types into it.
  - **Data the site has collected since the drafts**, which the policy must name too:
    - **Guests a member invites** (Bring a guest, `src/features/guest-invites/`): the member types her friend's name and
      email, so the club holds a non-member's details she gave no one herself. The friend gets one email with a personal
      link; accepting stores when she accepted and the waiver's exact words, and RSVPs her through Cal (which keeps her
      name and email as for any RSVP). An invitation is kept with no time limit today: only the member withdrawing it
      before it is accepted, or an erasure by the guest's address, removes it. Its retention is the owner's to set, and
      the policy must state it.
    - **The lead form** (`src/features/leads/`): a member writes to a Business member from her page; the message and the
      sender's name (her profile's, never typed) are kept for the recipient until she deletes it or either account is
      deleted, and emailed to her. Neither learns the other's address.
    - **Notification choices and emails** (TWCN-19, `docs/agents/notifications.md`): which groups of email a member or
      admin turned off or on (`notification_prefs`, kept until she changes it or her account is deleted), and every
      email the site sends: what is always sent (account and security, application decisions, payments and tickets,
      an RSVP's confirmation to a guest), what she can turn off (someone wrote to her, events she RSVP'd to, the Monday
      question), that each optional email carries a one-click unsubscribe that works signed out, and that the site
      sends through Cloudflare Email Sending. The outbox keeps each sent mail's address and text 30 days. The bell in
      the site's header lists the same notifications (`notifications`: which kind, where it leads, when, whether she
      read it; no message text), kept 90 days or until her account is deleted, with a choice per group to leave it off.
      A notification she chose to get in a daily or weekly summary is kept (its email's subject and text) until that
      summary is sent, at most a week; which events she was reminded of is kept 30 days.
    - **Browser push** (TWCN-19, `docs/agents/notifications.md`): for each device on which a member or admin pressed
      "Turn on notifications on this device", the push service's address for that browser and the two keys the browser
      made for it (`push_subscriptions`: the endpoint, its public key and auth secret, a short name such as "Chrome on
      Mac", when it was turned on and last reached), kept until she turns that device off or removes it, until the
      push service says the subscription is gone, or until her account is deleted; her push choice per group
      (`notification_prefs`). The site posts each push to the push service of her browser's maker: **Apple** (Safari,
      iPhone and iPad), **Google** (Chrome, Android), **Mozilla** (Firefox) or **Microsoft** (Edge), which carry it to
      her device. A push is encrypted to her device and says only "You have a new notification from The Women’s
      Collective" with a link to a page of the site, never a name, a message or an event; one waiting to go is kept at
      most a day.
    - **Private messages** (`docs/agents/messages.md`; only once the owner turns them on): the words two members
      write to each other, when, which of them has read what, and whether either blocked the other, kept by a separate
      service (`messages/`) that **Vercel** hosts with a database at **Neon**. The service holds account ids only: never a
      name, an address, a photo or a plan. A conversation is kept until either member's account is deleted, and then
      erased for both at once, or by an hourly comparison when the service did not answer. Neither the club's admins nor
      Eve can read a conversation. A member can report one message she received: that message, her reason and her name go
      to the club's inbox, like a contact message. An unread message is told to its reader in an email and on her bell that
      say only who wrote and never what; her choice is "Someone wrote to you" (Account → Notifications).
    - **Profile view counts**: for a Business member's page, a count per day of views by approved members and of lead
      messages, never who viewed, kept 400 days (`STATS_DAYS`; older days are dropped the next time her page is counted).
  The policy must name the operator (legal entity), a privacy contact, retention periods, members' rights and how
  to use them, and every processor above. What deleting an account does (owner's answer to question 36, audit A-22;
  `erasePerson` in `src/server/erase-person.ts`): everything the app keeps by her account or her address goes at
  once, except the admins' log of their own actions (an id, never her name or address) and failed sign-in counts
  (pseudonymised: an unsalted hash of the address, which anyone holding the address can match; gone within the
  hour); the nightly backups keep it up to 30 days; Eve's conversations end within 30 days; Cal keeps its record of the
  events she signed up for; the deletion of her Beehiiv subscription is queued with it (task M-8b): six tries over about four and a half hours,
  and one that still fails is shown to the admins on the mail status check, so the policy may say it is requested,
  not that it always succeeds; an
  account never confirmed is removed after 30 days. The account page's confirm step says the same, and the policy
  must not promise more.
- **Terms of membership** — what members agree to: membership, the account, the directory, what they post (the
  newsfeed), events, leaving, liability and governing law (an attorney should write liability and venue). Once
  payments are on (`docs/STRIPE-SETUP.md`): the fees, renewal and its reminder, the 3-month minimum, cancelling and
  refunds, and a ticket's refund when its event is cancelled or full. The guest waiver a guest accepts is the admins'
  own text on `/admin/guests`, not part of these terms.
- **Code of conduct** — what members expect of each other, the directory rule (not a mailing list), and how to
  report something and what happens next. `/contact` used to point its "Something happened" box at the code of
  conduct's "Reporting something" section; it now points at the contact form's "Reporting conduct" topic.

## What the removed drafts got wrong

Do not republish them as they were. They had:

- A yellow **TEMPLATE — NOT YET LEGAL ADVICE** box on every page, and open **[BRACKETS]** throughout: legal entity,
  privacy and reporting emails, retention periods, response period, reapplication period, county, review-group
  names, appeal deadline, `[IF GDPR APPLIES]`, `[JURISDICTION CHECK]`, `[ATTORNEY REQUIRED]`, `[DECISION NEEDED]`.
- **False claims about the system:** "There's no contact or partnership form on this site" (there are: `/contact`
  and `/partnerships`, stored in `inbox_messages`); "No newsletter platform is connected to this site" (Beehiiv is);
  third-party tools that left out Beehiiv, Google sign-in and OpenFreeMap; and nothing on the newsfeed, custom
  forms, Spotlight or review links.
- **Unsettled facts stated as settled:** "Membership is free. There are no dues, no tiers" (the fee is not decided;
  the FAQ leaves the question out for that reason), "We aim to answer within two weeks", and "in the Facebook group"
  (no such group is part of this site).

## Recovering the drafts

The drafts, the `LegalPage` layout (document tabs, "On this page" list, numbered sections) and their tests are in
commit `3f84d4aac9e6f864f24b8b99ccd5f0fa39201749` (`3f84d4a`, the parent of the removal commit):

```sh
git show 3f84d4a:src/features/legal/content.ts     # the three documents' text
git show 3f84d4a:src/features/legal/LegalPage.tsx  # the page layout
git show 3f84d4a:src/features/legal/heads.ts       # titles and descriptions (kept out of the entry chunk)
git show 3f84d4a:src/routes/privacy.tsx            # and terms.tsx, code-of-conduct.tsx
git show 3f84d4a:src/app/legal-route.test.tsx      # their tests
```

## Where to re-add the links

When the pages come back, restore each of these (all removed in the same commit):

- `src/app/seo.ts` `INDEXED` (that also puts them in `/sitemap.xml`), and `public/llms.txt` ("Policies" section).
- `AppFooter` in `src/app/layout/AppLayout.tsx`: the `Legal` nav in `.twc-footer__legal`, and the footer tests in
  `src/app/app-layout.test.tsx` (now they assert the opposite) and `src/app/status-pages.test.tsx`.
- Consent sentences in `src/features/contact/ContactForm.tsx` and `PartnershipForm.tsx`: the sentence "See the
  privacy policy." (with the link) was dropped from the end; the consent statement itself is unchanged. Consent
  wording is locked (AGENTS.md form-copy rule), so re-adding the sentence is a code change, not an admin edit.
- `/faq` (`src/routes/faq.tsx`): "What do you do with my information?" lost its closing "The full story is in our
  privacy policy." (restore the `link` and the `/privacy` target type); `public/llms-full.txt` mirrors it word for
  word (`src/app/llms-txt.test.ts`).
- `/contact` (`src/routes/contact.tsx`): the reporting box's "See Reporting something in our code of conduct."
  (`/code-of-conduct#report`), and its test in `src/app/contact-route.test.tsx`.
- `/fellowship` (`src/routes/fellowship.tsx`): the "Read the code of conduct" button under "Community principles",
  and its test in `src/app/fellowship-partnerships-route.test.tsx`.
- `/join`: consider linking the privacy policy and code of conduct from the "Privacy and membership" notice and the
  community guidelines (it never linked them).
- Not touched: custom forms imported from the CRM (`/f/<slug>`, `scripts/import-forms.ts`) whose consent label says
  "See the privacy policy." as plain text (form rows, editable in `/admin/forms`; check them when the policy returns), and the apex: its old legal pages stay served there (the three
  redirects were taken out of `migration/caddy-twc-redirects.caddy`, the rows in `migration/redirects.md` say "stays on
  apex", and the pages are in `KEEP_ON_APEX` in `scripts/migration-check.ts`). When the pages return, put all three back.
