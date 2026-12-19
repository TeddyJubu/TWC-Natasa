// "My profile" as the canvas draws it (owner's request, 2026-12-18: the Claude export's `profile()`): under her head, what
// she says about herself on the left, and her standing on the right. It shows what is saved; every block is hers or the
// server's, an empty one says what goes there, and one the club keeps no facts for isn't drawn. The cards that change it
// follow on the same page (src/routes/_authenticated/account.tsx).
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { Avatar, Button, ButtonLink, Chip, DialogClose, DialogShell, QueryGate, Stat, TextAnchor, TextButton } from "@/ui";
import type { Profile } from "@/features/members/queries";
import { passportLine } from "@/features/events/passport";
import { passportQuery } from "@/features/events/queries";
import { ownGuestbookQuery } from "@/features/guestbook/queries";
import { profileStatsQuery } from "@/features/leads/queries";
import { ownLexiconQuery } from "@/features/lexicon/queries";
import { benefitsOf, PRICE, tierHas, usd } from "@/features/membership/plans";
import { PortfolioBlock } from "@/features/portfolio/PortfolioBlock";
import { ownPortfolioQuery } from "@/features/portfolio/queries";
import { billingQuery } from "@/features/billing/queries";
import { MemberIdCard } from "./MemberIdCard";
import { asTags, EDIT_PROFILE, type ProfileEditor } from "./helpers";

/** How many Guestbook notes stand under Recommendations; the rest are in her Guestbook, further down. */
const NOTES = 2;

const Block = ({ title, className, children }: { title: string; className?: string; children: React.ReactNode }) => (
  <div className={cn("air-blk", className)}><h2>{title}</h2>{children}</div>
);

/** What isn't there yet, and the way to add it. */
const Quiet = ({ children }: { children: React.ReactNode }) => <p className="air-blk__quiet">{children}</p>;

const Tags = ({ items }: { items: readonly string[] }) => (
  <ul className="air-blk__tags">{items.map((t, i) => <li key={`${i}-${t}`}><Chip look="tag" tone="outline">{t}</Chip></li>)}</ul>
);

/**
 * `admin`: she holds the admin role, so nothing here sells her an upgrade. Without a membership she has only what is hers
 * to say (About, what she helps with and looks for) and who can see it: no passport, portfolio, month or member card.
 */
export function ProfileView({ userId, profile, avatar, applied, appliedAt, admin = false, editor, onPreview }: {
  userId: string; profile: Profile; avatar?: string; applied: boolean; appliedAt?: string; admin?: boolean;
  editor: Pick<ProfileEditor, "add">; onPreview: (e?: React.MouseEvent<HTMLElement>) => void;
}) {
  const approved = profile.status === "approved";
  // A Guest's page is its cover only (Tiers §2 "fullProfile"), so there is nowhere for a portfolio or notes to show.
  const full = approved && tierHas(profile.tier, "fullProfile");
  const adminOnly = admin && !approved;
  const bio = profile.bio.trim();
  const looking = profile.looking_for.trim();
  const tags = looking ? asTags(looking) : null;
  return (
    <div className="air-mine">
      <div className="air-mine__main">
        <Block title="About">
          {bio ? <p className="air-blk__bio">{bio}</p> : (
            <Quiet>Nothing here yet. Say what you make and who for. <TextButton onClick={() => editor.add("words", "bio")}>Add<span className="sr-only"> about you</span></TextButton></Quiet>
          )}
        </Block>
        <div className="air-mine__pair">
          <Block title="I can help with"><CanHelp userId={userId} /></Block>
          <Block title="I’m looking for">
            {tags ? <Tags items={tags} /> : looking ? <p>{looking}</p> : (
              <Quiet>No one named yet. <TextButton onClick={() => editor.add("words", "looking_for")}>Add<span className="sr-only"> who you’re looking for</span></TextButton></Quiet>
            )}
          </Block>
        </div>
        {approved && <Portfolio userId={userId} full={full} />}
        {full && <Block title="Recommendations"><Recommendations userId={userId} /></Block>}
      </div>
      <div className="air-mine__side">
        {approved && <Block title="Event passport"><Passport userId={userId} /></Block>}
        <Block title="Visibility">
          <p>
            {adminOnly ? "Your name, role, business and neighborhood show on what you post. Only you and the other admins see the rest."
              : !approved ? "Your card stays private until you’re welcomed in."
              : profile.directory_visible ? "Members can find you in the directory." : "You’re not in the directory yet, so only you and the admins see your card."}
            {!adminOnly && " The map shows your neighborhood only."}
          </p>
          <p className="air-blk__acts">
            <TextAnchor look="tool" href={`#${EDIT_PROFILE}`}>{adminOnly ? "Edit profile" : <>Edit profile &amp; privacy</>}</TextAnchor>
            {!adminOnly && <TextButton look="tool" onClick={onPreview} data-card-opener>View directory card</TextButton>}
          </p>
        </Block>
        {approved && (benefitsOf(profile.tier) === "business" ? <><Month userId={userId} /><Spotlight /></> : !admin && <Upgrade userId={userId} />)}
        {!adminOnly && (
          <Block title={approved ? "My member card" : "My application"}>
            <p>{approved ? "Your card for the door at events, and to share when you join." : "Your membership card, the way it stands today."}</p>
            <MemberCard profile={profile} avatar={avatar} applied={applied} appliedAt={appliedAt} />
          </Block>
        )}
      </div>
    </div>
  );
}

/** Her portfolio; on a tier without the full profile (a lapsed Member's) only while photos of hers are left, to remove. */
function Portfolio({ userId, full }: { userId: string; full: boolean }) {
  const left = useQuery(ownPortfolioQuery(userId)).data?.photos.length;
  return full || left ? <Block title="Portfolio"><PortfolioBlock userId={userId} /></Block> : null;
}

/** Her Lexicon's "I can help with" answer, the one members read on her page. */
function CanHelp({ userId }: { userId: string }) {
  const state = useQuery(ownLexiconQuery(userId));
  return (
    <QueryGate query={state} what="your lexicon">
      {(own) => {
        const answer = own.answers.can_help;
        const items = answer?.kind === "list" ? answer.items.filter((i) => i.trim()) : [];
        return items.length ? <Tags items={items} /> : <Quiet>Nothing here yet. <TextAnchor href="#lexicon">Add it in your lexicon</TextAnchor></Quiet>;
      }}
    </QueryGate>
  );
}

/** The canvas's Recommendations are what members wrote in her Guestbook and she said yes to. */
function Recommendations({ userId }: { userId: string }) {
  const state = useQuery(ownGuestbookQuery(userId));
  return (
    <QueryGate query={state} what="your guestbook">
      {({ approved }) => (approved.length === 0 ? <Quiet>None yet. What members write in your guestbook shows here once you approve it.</Quiet> : (
        <>
          <ul className="air-recs">
            {approved.slice(0, NOTES).map((n) => (
              <li key={n.id}>
                <Avatar name={n.writer.name} size="sm" />
                <figure><figcaption>{n.writer.name}</figcaption><blockquote>“{n.body}”</blockquote></figure>
              </li>
            ))}
          </ul>
          {approved.length > NOTES && <p className="air-blk__acts"><TextAnchor look="tool" href="#guestbook">All {approved.length} in your guestbook</TextAnchor></p>}
        </>
      ))}
    </QueryGate>
  );
}

/** "6 coffees · 2 panels · 1 market": the events she said she was going to, now over. */
function Passport({ userId }: { userId: string }) {
  const state = useQuery(passportQuery(userId));
  return (
    <QueryGate query={state} what="your event passport">
      {(passport) => {
        const line = passport && passportLine(passport);
        return line ? <><p>{line}</p><p className="air-blk__note">From your RSVPs.</p></> : <Quiet>No stamps yet. An event you RSVP to counts here once it’s over.</Quiet>;
      }}
    </QueryGate>
  );
}

/** Business: this month's views of her page and messages from it, the counts alone; by week under Messages and profile stats. */
function Month({ userId }: { userId: string }) {
  const state = useQuery(profileStatsQuery(userId));
  if (state.data && !state.data.open) return null;
  return (
    <Block title="This month">
      <QueryGate query={state} what="your profile stats">
        {(stats) => stats.open && (
          <div className="air-mine__stats">
            <Stat value={stats.month.views} label={stats.month.views === 1 ? "profile view" : "profile views"} />
            <Stat value={stats.month.leads} label={stats.month.leads === 1 ? "inquiry" : "inquiries"} />
          </div>
        )}
      </QueryGate>
    </Block>
  );
}

/** Business's yearly spotlight (tiers-spec.ts): she tells the club the date through the contact form, as /membership says. */
function Spotlight() {
  return (
    <div className="air-mine__field twc-c-butter">
      <h2>Your <i>spotlight</i></h2>
      <p>Once a year we feature you, on the date you choose, around a launch or an offer. Tell us yours and we’ll plan it with you.</p>
      <ButtonLink to="/contact" size="caps">Book my spotlight</ButtonLink>
    </div>
  );
}

function Upgrade({ userId }: { userId: string }) {
  // With her card on file the change is hers to make on her billing page; before that, the plans say how.
  const upgrades = !!useQuery(billingQuery(userId)).data?.upgrade;
  return (
    <div className="air-mine__field twc-c-cobalt">
      <h2>Promote your <i>business</i></h2>
      <p>Featured listing, a yearly spotlight, offers and profile stats come with Business.</p>
      <ButtonLink to={upgrades ? "/account/billing" : "/membership"} variant="on-cobalt" size="caps">Upgrade · {usd(PRICE.business.year)} a year</ButtonLink>
    </div>
  );
}

/** "Show my card": her membership card (`MemberIdCard`) over the page, to hold up at the door. */
function MemberCard({ profile, avatar, applied, appliedAt }: { profile: Profile; avatar?: string; applied: boolean; appliedAt?: string }) {
  const [open, setOpen] = React.useState(false);
  const approved = profile.status === "approved";
  return (
    <>
      <p className="air-blk__act"><Button size="caps" onClick={() => setOpen(true)}><span aria-hidden>✦</span> Show my card</Button></p>
      <DialogShell open={open} onClose={() => setOpen(false)} size="bare" label={approved ? "My member card" : "My application"}>
        <div className="lex-dialog air-mine__card">
          <DialogClose bare className="lex-dialog-x" aria-label="Close your member card">×</DialogClose>
          <MemberIdCard facts={{
            name: profile.full_name, avatar, profession: profile.role_title, neighborhood: profile.neighborhood ?? "",
            status: approved ? "approved" : "pending", applied, catalogueNumber: profile.catalogue_number, memberSince: profile.member_since, appliedAt,
          }} />
        </div>
      </DialogShell>
    </>
  );
}
