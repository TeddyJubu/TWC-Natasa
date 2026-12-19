// "On your page" on "My profile" (owner's design, 2026-12-19): what members read there, as it is saved: her cover image,
// About, what she helps with and looks for, her portfolio and recommendations, then her event passport. An empty block
// says what goes there. Beside it, under her membership: her month and spotlight (Business), or the way to Business.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Avatar, ButtonLink, Chip, QueryGate, Section, Stat, TextAnchor, TextButton } from "@/ui";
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
import { CoverImage } from "./CoverImage";
import { asTags, type ProfileEditor } from "./helpers";

/** How many Guestbook notes stand under Recommendations; the rest are in her Guestbook, further down. */
const NOTES = 2;

const Block = ({ title, children }: { title: string; children: React.ReactNode }) => <div className="air-blk"><h4>{title}</h4>{children}</div>;

/** What isn't there yet, and the way to add it. */
const Quiet = ({ children }: { children: React.ReactNode }) => <p className="air-blk__quiet">{children}</p>;

const Tags = ({ items }: { items: readonly string[] }) => (
  <ul className="air-blk__tags">{items.map((t, i) => <li key={`${i}-${t}`}><Chip look="tag" tone="outline">{t}</Chip></li>)}</ul>
);

/**
 * `adminOnly`, an admin with no membership, has only what is hers to say (About, what she helps with and looks for): no
 * cover, passport or portfolio, and no card to look at, for nobody opens her page.
 */
export function OnYourPage({ userId, profile, avatar, coverUrl, adminOnly = false, editor, onPreview }: {
  userId: string; profile: Profile; avatar?: string; coverUrl?: string; adminOnly?: boolean;
  editor: Pick<ProfileEditor, "add">; onPreview: (e?: React.MouseEvent<HTMLElement>) => void;
}) {
  const approved = profile.status === "approved";
  // A Guest's page is its cover card only (Tiers §2 "fullProfile"), so there is nowhere for an image, a portfolio or notes to show.
  const full = approved && tierHas(profile.tier, "fullProfile");
  const bio = profile.bio.trim();
  const looking = profile.looking_for.trim();
  const tags = looking ? asTags(looking) : null;
  return (
    <Section look="part" eyebrow={adminOnly ? "As it is saved" : "Preview · what members read"} title={adminOnly ? "What you’ve said" : "On your page"} className="me-page"
      action={!adminOnly && <TextButton look="tool" onClick={onPreview} data-card-opener>View directory card</TextButton>}>
      {/* On a tier without the full page (a lapsed Member's), only while there is an image of hers to take off. */}
      {(full || (approved && coverUrl)) && <CoverImage userId={userId} url={coverUrl} avatar={avatar} name={profile.full_name} shown={full} />}
      <Block title="About">
        {bio ? <p className="air-blk__bio">{bio}</p> : (
          <Quiet>Nothing here yet. Say what you make and who for. <TextButton onClick={() => editor.add("words", "bio")}>Add<span className="sr-only"> about you</span></TextButton></Quiet>
        )}
      </Block>
      <Block title="I can help with"><CanHelp userId={userId} /></Block>
      <Block title="I’m looking for">
        {tags ? <Tags items={tags} /> : looking ? <p>{looking}</p> : (
          <Quiet>No one named yet. <TextButton onClick={() => editor.add("words", "looking_for")}>Add<span className="sr-only"> who you’re looking for</span></TextButton></Quiet>
        )}
      </Block>
      {approved && <Portfolio userId={userId} full={full} />}
      {full && <Block title="Recommendations"><Recommendations userId={userId} /></Block>}
      {approved && <Block title="Event passport"><Passport userId={userId} /></Block>}
    </Section>
  );
}

/** Under her membership card: her month and spotlight (Business), or what Business adds. An admin is never sold a tier. */
export function Standing({ userId, profile, admin }: { userId: string; profile: Profile; admin: boolean }) {
  if (profile.status !== "approved") return null;
  return benefitsOf(profile.tier) === "business" ? <><Month userId={userId} /><Spotlight /></> : admin ? null : <Upgrade userId={userId} />;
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
      <h4>Your <i>spotlight</i></h4>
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
      <h4>Promote your <i>business</i></h4>
      <p>Featured listing, a yearly spotlight, offers and profile stats come with Business.</p>
      <ButtonLink to={upgrades ? "/account/billing" : "/membership"} variant="on-cobalt" size="caps">Upgrade · {usd(PRICE.business.year)} a year</ButtonLink>
    </div>
  );
}
