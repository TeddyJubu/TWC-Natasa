// Her profile page (owner's design "Public profile, member view", 2026-12-19, over the spec's §3; DESIGN.md "Profile"):
// her cover image, portrait and seal, who she is and what to do about it, what you share, then her book, and after it
// her guestbook and how to meet her. Only what the payload carries is drawn (the server leaves out what the reader may
// not see), and a page with nothing on it isn't there. Her own page is the one other members get, under a line that
// says so and what is missing from it.
import * as React from "react";
import { initials } from "@/index";
import { ButtonAnchor, ButtonLink, Flag, FoundingName, FoundingSaid, Icon, Img, TextLink } from "@/ui";
import { conName } from "./constellations";
import { BusinessLogo, Stickers } from "./LexiconCard";
import { BadgeStickers } from "@/features/badges/BadgeStickers";
import { PortfolioGallery } from "@/features/portfolio/PortfolioGallery";
import { partLabel } from "@/features/lexicon/prompts";
import type { BadgeId } from "@/features/badges/rules";
import { tierHas } from "@/features/membership/plans";
import { memberLabel, stickersOf, youBothLine } from "./lexicon-text";
import { hides, linksOf, pagesOf } from "./profile-pages";
import { BookIndex, ProfileBook, type LoadMeToo } from "./ProfileBook";
import { ProfileSeal } from "./ProfileSeal";
import type { LexiconProfile as Profile, MonthEvent, SeenPart } from "./lexicon-shape";

export type { MonthEvent };

export type MonthState = { status: "pending" } | { status: "error" } | { status: "ok"; events: MonthEvent[] };

export interface LexiconProfileProps {
  profile: Profile;
  /** "This month", read only when her profile carries that tab. */
  month?: MonthState;
  /** The members who share one of her favorites (Me too), loaded when the list opens. */
  loadMeToo: LoadMeToo;
  /** More buttons after Ask for an introduction (Book a coffee, Share), mounted by the page. */
  actions?: React.ReactNode;
  /** The empty "You both" strip's button (§9 "Find out what you share. Book a coffee."), mounted by the page. */
  bothAction?: React.ReactNode;
  /** "I know someone", beside what she is looking for, mounted by the page. */
  knowSomeone?: React.ReactNode;
  /** Her answer to this week's question, when she gave one this reader may see. */
  thisWeek?: { question: string; answer: string };
  /** Other features' sections after the book (Articles, My market), each with its own h2. */
  sections?: React.ReactNode;
  /** Her guestbook, when this reader may see it; `canSign` puts Sign the guestbook beside her name. */
  guestbook?: React.ReactNode;
  canSign?: boolean;
  /** Her badges from `memberBadgesQuery` (the card's own Founding and Ambassador until read). */
  badges?: readonly BadgeId[];
  /** "You both" as one sentence (the AI parts, SYE-94), when the page has one; the facts' own line otherwise. */
  bothSummary?: string;
}

const first = (name: string) => name.trim().split(/\s+/)[0] || name;
const sinceFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
const PAGE_TABS: readonly SeenPart[] = ["story", "business", "looking", "favorites", "fun"];
const names = (ids: readonly SeenPart[]) => ids.map(partLabel).join(", ");

/** To the textarea she writes her line in, not only to the section. */
const toGuestbook = () => document.querySelector<HTMLElement>("#guestbook textarea")?.focus({ preventScroll: true });

/** Over her own page: whose eyes this is through, and what they don't get. */
function OwnBar({ profile }: { profile: Profile }) {
  const { seen, tabs, card } = profile;
  const hidden = seen?.hidden ?? [];
  const empty = tabs.filter((t) => PAGE_TABS.includes(t.id) && !hidden.includes(t.id) && t.answers.length === 0
    // Her links are drawn on that page, so it is there without an answer.
    && !(t.id === "fun" && linksOf(profile).length > 0)).map((t) => t.id);
  const notes = [
    seen?.listed === false && "Your directory card is off, so nobody else can open this page yet.",
    card.basic && "On the Guest plan members see your photo, name and business, not the pages below.",
    hidden.length > 0 && `Hidden from everyone: ${names(hidden)}.`,
    seen?.constellation.length && `Only your constellation sees: ${names(seen.constellation)}.`,
    empty.length > 0 && `Not on your page until you add to them: ${names(empty)}.`,
  ].filter((n) => typeof n === "string");
  return (
    <aside aria-label="Your page as members see it" className="book-bar">
      <p><Icon name="eye" /><span className="book-mono">Viewing as a member</span> This is your page as signed-in members of the Collective see it. Visitors without an account see nothing.</p>
      <TextLink look="quiet" to="/account">Back to editing <span aria-hidden>→</span></TextLink>
      {notes.length > 0 && <ul>{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </aside>
  );
}

/** How to meet her: a note to the team, which introduces them. */
function Meet({ name, who }: { name: string; who: string }) {
  return (
    <section className="book-meet" aria-labelledby="meet-h">
      <p className="book-mono">How to meet</p>
      <h2 id="meet-h">Introductions go through a host.</h2>
      <p>Tell us why you’d like to meet. A host reads it and makes the introduction by email.</p>
      <ol>
        <li>You write a short note</li>
        <li>A host checks in with {name}</li>
        <li>You both get an email</li>
      </ol>
      <ButtonLink to="/contact" search={{ meet: who }}><Icon name="handshake" />Ask for an introduction</ButtonLink>
      <TextLink look="quiet" to="/contact" search={{ report: who }} className="book-meet__report">Report this profile</TextLink>
    </section>
  );
}

export function LexiconProfile({ profile, month, loadMeToo, actions, bothAction, knowSomeone, thisWeek, sections, guestbook, canSign, badges, bothSummary }: LexiconProfileProps) {
  const { card, own, star, youBoth } = profile;
  const name = first(card.name);
  const who = memberLabel(card);
  const work = [card.role, card.business].filter(Boolean).join(" · ");
  const place = card.constellation ? conName(card.constellation) : "";
  const kicker = [`Member no. ${card.catalogueNumber}`, profile.memberSince && `Since ${sinceFmt.format(new Date(profile.memberSince))}`, place].filter(Boolean).join(" · ");
  const both = youBoth ? youBothLine(youBoth) : "";
  const nameId = React.useId();
  const tag = badges ? <BadgeStickers badges={badges} max={3} className="book-badges" /> : <Stickers items={stickersOf(card)} className="book-badges" />;

  // A Guest's page is who she is, to everyone but herself (§8).
  const closed = card.basic === true && !own;
  const links = closed ? [] : linksOf(profile);
  const handle = links.find((l) => l.icon === "instagram")?.label;
  const events = month?.status === "ok" && !hides(profile, "month") ? month.events.slice(0, 3) : [];
  const pages = closed ? [] : pagesOf(profile, events, links);
  const has = (id: string) => pages.some((p) => p.id === id);
  // Her first photos are taped into her story and beside her line; the rest are her portfolio.
  const photos = closed ? [] : [...(profile.photos ?? [])];
  const storyPhoto = has("story") ? photos.shift() : undefined;
  const linePhoto = pages.some((p) => p.id === "favorites" && p.answers.some((a) => a.prompt === "motto")) ? photos.shift() : undefined;
  const index = [{ id: "cover", anchor: "cover", label: "Cover" }, ...pages.map((p) => ({ id: p.id, anchor: p.anchor, label: p.title })), ...(guestbook ? [{ id: "guestbook", anchor: "guestbook", label: "Guestbook" }] : [])];

  return (
    <div data-con={card.constellation} className="book">
      {own && <OwnBar profile={profile} />}
      <section id="cover" className="book-cover" aria-labelledby={nameId}>
        <div className="book-banner" data-plain={!profile.cover || undefined}>{profile.cover && <Img src={profile.cover} alt="" fetchPriority="high" />}</div>
        <div className="book-id">
          <div className="book-portrait"><Img src={card.image} alt={card.imageAlt ?? ""} fallback={<span aria-hidden>{initials(card.name)}</span>} /></div>
          <ProfileSeal card={card} star={star} />
          <div className="book-who">
            <p className="book-mono">{kicker}</p>
            {/* Her badge below says "Founding Member", so the sign before her name is silent; without that badge it is said here. */}
            <h1 id={nameId}><FoundingName name={card.name} founding={card.founding} /></h1>
            {card.founding && badges && !badges.includes("founding") && <FoundingSaid />}
            {(work || card.logo) && <p className="book-work"><BusinessLogo card={card} />{work}</p>}
            <ul className="book-facts">
              {card.neighborhood && <li><Icon name="map-pin" />{[card.neighborhood, place].filter(Boolean).join(", ")}</li>}
              {handle && <li><Icon name="instagram" />{handle}</li>}
              {tierHas(card.tier, "goldRibbon") && <li><Flag>{card.tier === "nonprofit" ? "Nonprofit member" : "Business member"}</Flag></li>}
            </ul>
            {tag}
          </div>
          <div className="book-acts">
            {!own && <ButtonLink to="/contact" search={{ meet: who }}><Icon name="handshake" />Ask for an introduction</ButtonLink>}
            {canSign && <ButtonAnchor href="#guestbook" variant="outline" onClick={toGuestbook}><Icon name="pencil" />Sign the guestbook</ButtonAnchor>}
            {actions}
          </div>
        </div>
      </section>

      <div className="book-body">
        {(profile.bio?.trim() || card.currently || thisWeek) && (
          <div className="book-intro">
            {profile.bio?.trim() && <p className="book-bio">{profile.bio}</p>}
            {(card.currently || thisWeek) && (
              <div>
                {card.currently && <p className="lex-currently"><span>Currently:</span> {card.currently}</p>}
                {thisWeek && (
                  <figure className="lex-week">
                    <figcaption><span>This week</span> {thisWeek.question}</figcaption>
                    <blockquote>{thisWeek.answer}</blockquote>
                  </figure>
                )}
              </div>
            )}
          </div>
        )}

        {youBoth && (
          <section className="lex-both" aria-label="What you share">
            <span className="lex-both-k" aria-hidden>✦ In common</span>
            {both ? <p>{bothSummary ?? `${both}.`}</p> : <><p>Find out what you share. Book a coffee.</p>{bothAction}</>}
          </section>
        )}

        {pages.length > 0 ? (
          <div className="book-open">
            <BookIndex label={own ? "Your pages" : `${name}’s pages`} entries={index} />
            <div className="book-spreads">
              <ProfileBook card={card} name={card.name} pages={pages} links={links} events={events} monthFailed={month?.status === "error"}
                website={links.find((l) => l.icon === "globe")?.href} storyPhoto={storyPhoto} linePhoto={linePhoto} loadMeToo={loadMeToo} knowSomeone={own ? undefined : knowSomeone} />
            </div>
          </div>
        ) : !closed && (
          <p className="book-blank">{own ? <>Your book is empty. <TextLink to="/account">Write your first page</TextLink> and it opens here.</> : `${name} hasn’t filled in her pages yet. Ask for an introduction and hear it from her.`}</p>
        )}

        {photos.length > 0 && <section className="book-after" aria-labelledby="portfolio-h"><h2 id="portfolio-h">Portfolio</h2><PortfolioGallery photos={photos} label={`${name}’s portfolio`} /></section>}
        {sections}

        {(guestbook || !own) && (
          <div className="book-end" data-alone={!(guestbook && !own) || undefined}>
            {guestbook}
            {!own && <Meet name={name} who={who} />}
          </div>
        )}
      </div>
    </div>
  );
}
