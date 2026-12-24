// The directory's people as the canvas draws them (`.dcard`, owner's request, 2026-12-18): a 4:5 portrait with her
// badges on it, her name, work, place and one line, and View profile, which opens the page's one dialog (`.dprof`).
// The dialog holds what the Lexicon card's back offered here before: her answers, Looking for, her promotion, Say hi and
// the way to her page. The Lexicon cards stay everywhere else. Every fact is the server's (`lexiconDirectoryQuery`); a
// field she hasn't filled is left out, and no photo is her initials, never a stand-in.
import * as React from "react";
import { flushSync } from "react-dom";
import { cn, initials, safeHref } from "@/index";
import { BadgeStickers } from "@/features/badges/BadgeStickers";
import { FollowButton } from "@/features/follows/FollowButton";
import type { BadgeId } from "@/features/badges/rules";
import { PROMPTS } from "@/features/lexicon/prompts";
import { tierHas } from "@/features/membership/plans";
import { ButtonLink, DialogClose, DialogShell, Img, ShowMore, TextAnchor, TextButton } from "@/ui";
import { conName } from "./constellations";
import type { LexiconCard as Card } from "./lexicon-shape";
import { SAY_HI_HREF } from "./lexicon-text";
import { SAMPLE } from "./sample";

/** What a person's card shows: the part of her Lexicon card it draws. */
export type Person = Pick<Card, "name" | "role" | "business"> & Partial<Pick<Card, "image" | "line" | "constellation" | "tier" | "founder" | "featured">>;

const Portrait = ({ card, alt = "", eager }: { card: Pick<Person, "name" | "image">; alt?: string; eager?: boolean }) => (
  <Img src={card.image} alt={alt} loading={eager ? "eager" : "lazy"} decoding="async" fallback={<span className="dcard-mono" aria-hidden>{initials(card.name)}</span>} />
);

/** The canvas's badges on the photo, each from a stored fact: the roster's founder, this week's pick, her tier. The founding flag is not shown in the directory (owner's request, 2026-12-24). */
function CanvasBadges({ card }: { card: Person }) {
  const business = !!card.tier && tierHas(card.tier, "goldRibbon");
  if (!card.founder && !card.featured && !business) return null;
  return (
    <div className="dcard-badges">
      {card.founder && <span className="dbadge is-founder">Founder</span>}
      {card.featured && <span className="dbadge is-featured">Featured this week</span>}
      {business && <span className="dbadge">Business</span>}
    </div>
  );
}

/** Where she is: her constellation alone, one of the club's five areas (owner's request, 2026-12-24). */
const where = (card: Person) => (card.constellation ? conName(card.constellation) : "");

function Job({ card }: { card: Person }) {
  if (!card.role && !card.business) return null;
  return <p className="dcard-job">{card.role}{card.business && <span>{card.business}</span>}</p>;
}

/** `children` is what she leads to, at the card's foot: View profile. */
export function PersonCard({ card, children }: { card: Person; children: React.ReactNode }) {
  return (
    <article className="dcard" aria-label={card.name}>
      <div className="dcard-ph"><Portrait card={card} /></div>
      <CanvasBadges card={card} />
      <h2>{card.name}</h2>
      <Job card={card} />
      {where(card) && <p className="dcard-where">{where(card)}</p>}
      {card.line && <p className="dcard-line">{card.line}</p>}
      {children}
    </article>
  );
}

/** The closing card (canvas `.dcard-more`): a dashed frame with a plus, and why it is there. */
export function MoreMembersCard() {
  return (
    <div className="dcard">
      <div className="dcard-ph dcard-more-ph" aria-hidden><span>+</span></div>
      <h2>More members joining</h2>
      <p className="dcard-job">Profiles on the way<span>New members are added as they finish their headshots and profiles.</span></p>
    </div>
  );
}

/** How many more cards each press brings: whole rows of three and of two. */
const STEP = 12;

/** The grid: the first twelve and then twelve more a press, or as a `sample` the first six and then everyone. Keyed by the page on what is filtered, so a new answer starts over. */
export function People({ people, sample = false, closing, onOpen }: { people: readonly Card[]; sample?: boolean; /** End with "More members joining". */ closing: boolean; onOpen: (key: string) => void }) {
  const first = sample ? SAMPLE : STEP;
  const [limit, setLimit] = React.useState(first);
  const list = React.useRef<HTMLUListElement>(null);
  const shown = people.slice(0, limit), left = people.length - shown.length;
  // The button moves down (or goes), so the focus lands on the first card it brought.
  const more = () => {
    flushSync(() => setLimit(sample ? people.length : limit + STEP));
    list.current?.children[limit]?.querySelector("button")?.focus();
  };
  return (
    <>
      <ul ref={list} aria-label="Members" className="dir-people">
        {shown.map((card) => (
          <li key={card.key}>
            <PersonCard card={card}>
              {/* One control with two places to press: the words, and the portrait (its ::before, twc-app.css). */}
              <TextButton look="quiet" className="dcard-view" aria-haspopup="dialog" onClick={() => onOpen(card.key)}>View profile<span className="sr-only"> of {card.name}</span> <span aria-hidden>→</span></TextButton>
            </PersonCard>
          </li>
        ))}
        {closing && left === 0 && <li><MoreMembersCard /></li>}
      </ul>
      <p role="status" className="sr-only">{limit > first && `Showing ${shown.length} of ${people.length} members`}</p>
      {left > 0 && <ShowMore className="dir-more" onClick={more}>{sample ? "View all members" : "See more members"}</ShowMore>}
    </>
  );
}

const Fact = ({ name, children }: { name: string; children: React.ReactNode }) => <div className="dprof-ind"><dt>{name}</dt><dd>{children}</dd></div>;

/** Her profile over the page (canvas `openProfile()`). `own` is the reader's own card: no Say hi to herself. */
export function ProfileDialog({ card, badges, own = false, onClose }: { card: Card | null; badges?: readonly BadgeId[]; own?: boolean; onClose: () => void }) {
  // Keep the last card while the dialog closes, so it never paints empty.
  const [c, setC] = React.useState(card);
  if (card && card !== c) setC(card);
  return (
    <DialogShell open={card !== null} onClose={onClose} size="bare" label={c ? c.name : "Member"}>
      {c && <Profile card={c} badges={badges} own={own} />}
    </DialogShell>
  );
}

function Profile({ card, badges, own }: { card: Card; badges?: readonly BadgeId[]; own: boolean }) {
  const { answers, lookingFor, promotion } = card.back;
  const links = [...(card.website ? [{ label: "Website", url: card.website }] : []), ...(card.socials ?? [])]
    .flatMap((l) => { const href = safeHref(l.url); return href ? [{ label: l.label, href }] : []; });
  // The founding flag is not shown in the directory; the badges the canvas has no drawing for keep their stickers.
  const others = (badges ?? (card.ambassador ? ["ambassador" as const] : [])).filter((b) => b !== "founding");
  return (
    <div className="dprof">
      <div className={cn("dprof-media", card.logo && "dprof-media--two")}>
        <figure className="dcard-ph"><Portrait card={card} alt={card.imageAlt} eager /></figure>
        {card.logo && <figure className="dcard-ph dprof-work"><Img src={card.logo} alt={`${card.business || card.name} logo`} decoding="async" /></figure>}
      </div>
      <div className="dprof-txt">
        <CanvasBadges card={card} />
        <h2>{card.name}</h2>
        <Job card={card} />
        <p className="dcard-where">{[where(card), `Star #${card.catalogueNumber}`, card.starFull && "Full star"].filter(Boolean).join(" · ")}</p>
        <BadgeStickers badges={others} max={others.length} className="dprof-stickers" />
        {card.line && <p className="dprof-line">{card.line}</p>}
        {card.currently && <p className="dprof-now"><span>Currently:</span> {card.currently}</p>}
        <dl>
          {card.specialty && <Fact name="Specialties">{card.specialty}</Fact>}
          {card.industry && <Fact name="Industry">{card.industry}</Fact>}
          {answers.map((a) => <Fact key={a.prompt} name={PROMPTS[a.prompt]?.card ?? a.label}>{a.text}</Fact>)}
          {promotion && <Fact name="Now">{promotion}</Fact>}
          {lookingFor && <Fact name="Looking for">{lookingFor}</Fact>}
        </dl>
        {links.length > 0 && <p className="dprof-links">{links.map((l) => <TextAnchor key={l.label} look="quiet" className="twc-hit" href={l.href} newTab>{l.label} <span aria-hidden>↗</span></TextAnchor>)}</p>}
        <div className="dprof-acts">
          {!own && <ButtonLink to={SAY_HI_HREF}>Say hi<span className="sr-only"> to {card.name}</span></ButtonLink>}
          {!own && <FollowButton member={{ name: card.name, catalogueNumber: card.catalogueNumber, constellation: card.constellation }} />}
          <ButtonLink to="/members/$slug" params={{ slug: card.slug }} variant="outline">Learn more<span className="sr-only"> about {card.name}</span></ButtonLink>
        </div>
      </div>
      {/* Last in the page, as in every dialog of the library, so its first link has the focus. */}
      <DialogClose bare className="dprof-x" aria-label="Close">×</DialogClose>
    </div>
  );
}
