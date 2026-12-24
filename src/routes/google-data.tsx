import { Fragment } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { TextAnchor } from "@/ui";
import {
  BACKFILL_DAYS, BACKFILL_MAX, BACKUP_DAYS, CONTACT, GOOGLE_SCOPE, GOOGLE_SCOPE_WORDS, STORED_CONNECTION, STORED_MESSAGE, SYNC_EVERY, USER_DATA_POLICY,
} from "@/features/google-data/facts";

// The Google consent screen's privacy-policy URL for admin Mail (owner's decision, 2026-12-08). Not the site's privacy
// policy, which is /privacy; open without the PIN (pin-open.ts), noindex, linked only from the footer.
const TITLE = "Google data in admin Mail — The Women’s Collective";
const DESCRIPTION = "What The Women’s Collective’s admin Mail accesses, uses, stores and shares from the club’s Gmail account.";

export const Route = createFileRoute("/google-data")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: GoogleDataPage,
});

/** The scope's address, cut after each slash of its path: a phone breaks the line there, not mid-word. */
const scopeParts = GOOGLE_SCOPE.split(/(?<=[^/]\/)(?!\/)/);
const list = (fields: Record<string, string>) => Object.values(fields).join("; ");

function Part({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`${id}-h`} className="flex flex-col gap-3">
      <h2 id={`${id}-h`} className="twc-h2">{title}</h2>
      {children}
    </section>
  );
}

function GoogleDataPage() {
  return (
    <AppPage>
      <AppNav bare />
      <main id="main" tabIndex={-1} className="outline-none">
        <section className="twc-phd">
          <div className="min-w-0">
            <p className="twc-eyebrow">Admin Mail</p>
            <h1 className="twc-display">Google data in admin Mail.</h1>
            <p className="twc-lede">
              How the admin panel of The Women’s Collective accesses, uses, stores and shares data from the club’s Gmail
              account. This page covers only that; it is not the site’s privacy policy, which is <TextAnchor href="/privacy">a page of its own</TextAnchor>.
            </p>
          </div>
        </section>

        <section className="twc-sec">
          <div className="flex max-w-[72ch] flex-col gap-12">
            <Part id="access" title="What it accesses">
              <p>
                One Gmail account: the one the club’s addresses forward to, named in the server’s settings. The site
                reaches it only after an admin of The Women’s Collective connects it with Connect Gmail in the admin
                panel and the account’s owner allows it at Google; any other Google account is refused, and its
                permission given back at once.
              </p>
              <p>
                It asks for one permission, <code className="[overflow-wrap:anywhere]">{scopeParts.map((part, i) => <Fragment key={i}>{i > 0 && <wbr className="sm:hidden" />}{part}</Fragment>)}</code>, which Google describes as: “{GOOGLE_SCOPE_WORDS}”
                The site does not send mail through Gmail and never deletes mail for good: mail an admin moves to Trash
                stays in Gmail’s Trash, which Gmail itself empties after 30 days. It shows and keeps only mail to or
                from the club’s addresses. To tell which new mail that is, the server reads the headers of each new
                message in the account (sender, recipients, subject) and drops those of any other mail at once, without
                reading its body; the server checks every message, list, search and attachment against the club’s
                addresses, so the account’s other mail is never stored or shown to anyone.
              </p>
            </Part>

            <Part id="use" title="How it uses it">
              <p>
                Admins of The Women’s Collective read and answer mail addressed to the club inside the admin panel: they
                see the list, open a message or a conversation as plain text, download its attachments, reply to the
                sender or to everyone on it, forward it with its attachments, write a new message from the club’s
                address, archive it, move it back to the inbox, star it, mark it read or unread, and move it to Trash or
                Spam and back out. Those changes are made in Gmail too. Replies, forwards and new messages are sent by the
                site’s own email service, and a copy is then added to the Gmail account’s Sent.
              </p>
              <p>
                Nothing else. It is not used for advertising, not sold, and not given to any AI system or used to train
                one.
              </p>
            </Part>

            <Part id="store" title="What it stores">
              <p>
                On connecting, the site copies the headers of the club’s mail from the last {BACKFILL_DAYS} days (at most
                {" "}{BACKFILL_MAX.toLocaleString("en-US")} messages), then keeps that copy in step with Gmail {SYNC_EVERY}: new club mail is added, and mail deleted in Gmail is removed. For each message it keeps:{" "}
                {list(STORED_MESSAGE)}.
              </p>
              <p>
                It never stores a message’s body or its attachments: a body is fetched from Gmail when an admin opens it
                and shown as plain text, with no remote images loaded, and an attachment is passed straight to the admin
                who downloads it, or, when an admin forwards the message, to the site’s email service that sends it.
              </p>
              <p>About the connection it keeps: {list(STORED_CONNECTION)}.</p>
              <p>
                The admin panel’s activity log records which admin opened, changed, answered or forwarded which message,
                by Gmail’s message id only, never its content, and how many addresses each new message or forward went
                to, never which. These records stay in the site’s own database. Its nightly
                backups, which include them, are kept on the server until the nightly cleanup finds them more than
                {" "}{BACKUP_DAYS} full days old, and an encrypted copy of each is kept off-site.
              </p>
              <p>
                Disconnecting deletes the copy and the token, and gives the permission back to Google. Deleting a
                member’s account on the site also deletes the copied headers that carry her address.
              </p>
            </Part>

            <Part id="share" title="Who it is shared with">
              <p>
                No one, beyond what answering mail takes. A reply goes to the person it answers (and, when an admin
                replies to all, to the others it was sent to), and it carries what any email reply does: the original’s
                subject and its Message-ID and References headers, so it stays in the same conversation. A forward goes
                only to the addresses the admin types, with the original’s sender, date, subject, recipients, text and
                attachments, as any forwarded email does. The site’s own service providers handle the data only to run
                the site: Cloudflare carries the site’s traffic, sends the replies, forwards and new messages admins
                write (with what each carries and the addresses it goes to) and holds the encrypted off-site backups.
              </p>
            </Part>

            <Part id="limited-use" title="Google’s Limited Use requirements">
              <p>
                The Women’s Collective’s use and transfer to any other app of information received from Google APIs will
                adhere to <a className="twc-inlink" href={USER_DATA_POLICY}>Google API Services User Data Policy</a>,
                including the Limited Use requirements.
              </p>
            </Part>

            <Part id="revoke" title="Stopping it">
              <p>
                An admin can press Disconnect in the admin panel’s Mail section at any time. The account’s owner can also
                remove the site’s access at <a className="twc-inlink" href="https://myaccount.google.com/connections">myaccount.google.com/connections</a>;
                the site notices at its next sync and stops.
              </p>
              <p>Questions: <a className="twc-inlink" href={`mailto:${CONTACT}`}>{CONTACT}</a>.</p>
            </Part>
          </div>
        </section>
      </main>
      <AppFooter bare />
    </AppPage>
  );
}
