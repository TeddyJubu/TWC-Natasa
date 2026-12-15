// The Lexicon member card (Nataša's spec §2): a page from the Collective's friendship book. The front is her
// constellation's tab with her star number, the polaroid, her name in the italic serif, her work, her neighborhood
// pill, her "Currently" line in handwriting and up to three washi stickers; the back is three lexicon answers she
// picked, her "Looking for" line and Learn more / Say hi. It turns over on hover (a fine pointer), on a tap and from
// the keyboard; under reduced motion it swaps faces without turning. The face out of sight is inert, so neither a
// screen reader nor Tab reaches it. Only what the payload carries is drawn: an empty field is dropped.
import * as React from "react";
import { flushSync } from "react-dom";
import { cn, initials } from "@/index";
import { JoinButton } from "@/app/layout/twc";
import { conName } from "./constellations";
import type { ConId, LexiconCard as Card } from "./lexicon-shape";
import { SAY_HI_HREF, stickersOf } from "./lexicon-text";
import { BadgeStickers } from "@/features/badges/BadgeStickers";
import { PROMPTS } from "@/features/lexicon/prompts";
import { tierHas } from "@/features/membership/plans";
import type { BadgeId } from "@/features/badges/rules";
import { ButtonLink, Img, Photo } from "@/ui";


export type CardVersion = "member" | "visitor";

export interface LexiconCardProps {
  card: Card;
  /** "visitor": front only, the back invites her to join (built for the owner's switch; no page shows it yet). */
  version?: CardVersion;
  /** The slightly bigger card an ambassador gets on her constellation's page (only drawn for an ambassador). */
  lead?: boolean;
  /** Heading level of her name, so a card sits under the page's own headings. */
  headingLevel?: 2 | 3;
  /** Her badges from `memberBadgesQuery` (`badges[card.key] ?? []`); until they are read, the card's own Founding and Ambassador. */
  badges?: readonly BadgeId[];
  className?: string;
}

/** A small, steady tilt from her number, so a sheet of cards looks pinned by hand and never reshuffles. */
const tiltOf = (n: number) => String(((n % 5) + 5) % 5);

const first = (name: string) => name.trim().split(/\s+/)[0] || name;

function Tab({ con, number, ambassador }: { con?: ConId; number: number; ambassador: boolean }) {
  return (
    <p className="lex-tab">
      {con && <span>{conName(con)}</span>}
      {ambassador && <b>Ambassador</b>}
      <span className="lex-tab-no">Star #{number}</span>
    </p>
  );
}

export function Polaroid({ card, sizes = "260px", eager = false, className }: { card: Pick<Card, "name" | "image" | "imageAlt" | "catalogueNumber">; sizes?: string; eager?: boolean; className?: string }) {
  return (
    <figure className={cn("lex-polaroid", className)} data-tilt={tiltOf(card.catalogueNumber)}>
      <Photo
        src={card.image} alt={card.imageAlt ?? ""} sizes={sizes} loading={eager ? "eager" : "lazy"} decoding="async" className="lex-photo"
        fallback={<div className="lex-photo lex-mat" aria-hidden><span>{initials(card.name)}</span></div>}
      />
    </figure>
  );
}

/** The corner's washi stickers (spec §2, at most 3): her computed badges once read, else the card's own flags. */
export function CornerStickers({ card, badges }: { card: Card; badges?: readonly BadgeId[] }) {
  return badges ? <BadgeStickers badges={badges} max={3} className="lex-stickers" /> : <Stickers items={stickersOf(card)} />;
}

export function Stickers({ items, className }: { items: string[]; className?: string }) {
  if (items.length === 0) return null;
  return (
    <ul className={cn("lex-stickers", className)} aria-label="Badges">
      {items.map((s, i) => <li key={s} className="lex-washi" data-washi={String(i)}>{s}</li>)}
    </ul>
  );
}

export function FullStar() {
  return (
    <span className="lex-fullstar">
      <svg viewBox="0 0 24 24" aria-hidden><path d="m12 2.6 2.9 6 6.5.9-4.7 4.6 1.1 6.5L12 17.5l-5.8 3.1 1.1-6.5L2.6 9.5l6.5-.9Z" /></svg>
      Full star
    </span>
  );
}

const hoverQuery = "(hover: hover) and (pointer: fine)";
/** Where the mouse last moved on the page (one listener for every card), so an enter can tell a pointer that crossed
 *  into a card from one the card came to (drawn or scrolled under it). Null until the mouse first moves. */
let lastPointer: { x: number; y: number } | null = null;
let tracking = false;
function trackPointer() {
  if (tracking) return;
  tracking = true;
  document.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") lastPointer = { x: e.clientX, y: e.clientY }; }, { capture: true, passive: true });
}

/** One member's card, front and back. */
export function LexiconCard({ card, version = "member", lead = false, headingLevel = 3, badges, className }: LexiconCardProps) {
  const [turned, setFlipped] = React.useState(false);
  const frontTurn = React.useRef<HTMLButtonElement>(null);
  const backTurn = React.useRef<HTMLButtonElement>(null);
  const hoverTimer = React.useRef<number | undefined>(undefined);
  // Where the pointer came in, when it came in without moving: a card drawn under a resting pointer (the map's dialog
  // opening where she clicked, a new sheet) or scrolled under it gets an enter from the browser at the pointer's last
  // spot. That card turns only once the pointer moves on it, so it never spins by itself; one the pointer crosses into
  // turns on the enter.
  const enteredAt = React.useRef<{ x: number; y: number } | null>(null);
  React.useEffect(trackPointer, []);
  const H = headingLevel === 2 ? "h2" : "h3";
  // The gold ribbon and the promotion line come with Business benefits, Nonprofit included (§2, Tiers §1).
  const business = tierHas(card.tier, "goldRibbon");
  // The Guest tier's basic card (§8): the front only, with no Currently line and nothing to turn over.
  const basic = card.basic === true;
  const work = [card.role, card.business].filter(Boolean).join(" · ");
  const visitor = version === "visitor";
  const { answers, lookingFor, promotion } = card.back;
  // A back with nothing on it (no answers she picked, no Looking for, no promotion) isn't offered: the card stays a
  // front with Learn more, as the basic card does. The visitor's back is the invitation, so it always has one.
  const noBack = basic || (!visitor && answers.length === 0 && !lookingFor && !(business && promotion));
  // A card with no back never turns, hover included.
  const flipped = turned && !noBack;
  const name = first(card.name);

  React.useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  // The face being left turns inert, which drops its focus: the turn is committed first, then focus moves across.
  const turn = (to: boolean) => {
    window.clearTimeout(hoverTimer.current);
    flushSync(() => setFlipped(to));
    (to ? backTurn : frontTurn).current?.focus();
  };
  // Hover turns it only for a fine pointer, after a short pause so sweeping across a sheet doesn't spin every card.
  const hover = (to: boolean) => (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse" || !window.matchMedia?.(hoverQuery).matches) return;
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => {
      // Keyboard focus on the face being left goes across with the turn instead of being dropped by inert.
      const leaving = (to ? frontTurn : backTurn).current?.closest(".lex-face");
      if (leaving?.contains(document.activeElement)) turn(to);
      else setFlipped(to);
    }, to ? 140 : 60);
  };

  return (
    <article
      className={cn("lex-card", lead && card.ambassador && "lex-card--lead", business && "lex-card--business", className)}
      data-con={card.constellation}
      data-flipped={flipped || undefined}
      aria-label={card.name}
      onPointerEnter={noBack ? undefined : (e) => {
        enteredAt.current = null;
        if (e.pointerType !== "mouse") return;
        // The enter comes before the move that carried the pointer in, so `lastPointer` is still where it was before.
        const was = lastPointer;
        if (was && (was.x !== e.clientX || was.y !== e.clientY)) hover(true)(e);
        else enteredAt.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerMove={noBack ? undefined : (e) => {
        const at = enteredAt.current;
        if (!at || (at.x === e.clientX && at.y === e.clientY)) return;
        enteredAt.current = null; // armed once per visit
        hover(true)(e);
      }}
      onPointerLeave={noBack ? undefined : (e) => { enteredAt.current = null; hover(false)(e); }}
    >
      <div className="lex-inner">
        <div className="lex-face lex-front" inert={flipped}>
          <Tab con={card.constellation} number={card.catalogueNumber} ambassador={card.ambassador} />
          {business && <span className="lex-ribbon" role="img" aria-label="Business member"><span aria-hidden>★</span></span>}
          <CornerStickers card={card} badges={badges} />
          <Polaroid card={card} sizes={lead ? "300px" : "240px"} />
          <H className="lex-name">{card.name}</H>
          {(work || card.logo) && <p className="lex-work"><BusinessLogo card={card} />{work}</p>}
          {(card.neighborhood || card.starFull) && (
            <p className="lex-meta">
              {card.neighborhood && <span className="lex-pill">{card.neighborhood}</span>}
              {card.starFull && <FullStar />}
            </p>
          )}
          {card.currently && <p className="lex-currently"><span>Currently:</span> {card.currently}</p>}
          {noBack ? (
            <div className="lex-acts lex-basic-acts">
              <ButtonLink to="/members/$slug" params={{ slug: card.slug }} variant="outline" size="caps">
                Learn more<span className="sr-only"> about {card.name}</span>
              </ButtonLink>
            </div>
          ) : (
          // eslint-disable-next-line no-restricted-syntax -- the card's face, which turns it over
          <button
            ref={frontTurn}
            type="button"
            className="lex-turn"
            aria-label={visitor ? `Turn over ${name}’s card` : `Turn over: read ${name}’s lexicon`}
            onClick={() => turn(true)}
          >
            <span aria-hidden>Turn over ↻</span>
          </button>
          )}
        </div>

        {!noBack && <div
          className="lex-face lex-back"
          inert={!flipped}
          onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); turn(false); } }}
        >
          <Tab con={card.constellation} number={card.catalogueNumber} ambassador={card.ambassador} />
          {/* eslint-disable-next-line no-restricted-syntax -- the card's back, which turns it again */}
          <button ref={backTurn} type="button" className="lex-turnback" aria-label={`Turn ${name}’s card back`} onClick={() => turn(false)}>
            <span aria-hidden>↺</span>
          </button>
          {visitor ? (
            <div className="lex-invite">
              <p className="lex-back-title">{name}’s lexicon</p>
              <p>Members read each other’s answers, what they’re looking for and how to say hi.</p>
              <JoinButton size="caps">Join to read more</JoinButton>
            </div>
          ) : (
            <>
              <p className="lex-back-title">{name}’s lexicon</p>
              {/* "only": no picked answer this reader may see, just Looking for or a promotion, set at the top in the answers'
                  hand with a plain line pointing to her page (her picks may be on a tab hidden from this reader, so it never
                  says she has none), never one line floating in a blank card. */}
              <div className="lex-back-body" data-sparse={answers.length === 0 ? "only" : answers.length < 3 || undefined}>
                {answers.length > 0 && (
                  <dl className="lex-answers">
                    {answers.slice(0, 3).map((a) => (
                      <div key={a.prompt}><dt>{PROMPTS[a.prompt]?.card ?? a.label}</dt><dd>{a.text}</dd></div>
                    ))}
                  </dl>
                )}
                {business && promotion && <p className="lex-promo"><span>Now</span> {promotion}</p>}
                {lookingFor && <p className="lex-looking"><span>Looking for</span> <span className="lex-looking-t">{lookingFor}</span></p>}
                {answers.length === 0 && <p className="lex-back-note">More of {name}’s lexicon is on her page.</p>}
              </div>
              {(card.neighborhood || card.starFull) && (
                <p className="lex-meta lex-back-meta">
                  {card.neighborhood && <span className="lex-pill">{card.neighborhood}</span>}
                  {card.starFull && <FullStar />}
                </p>
              )}
              <div className="lex-acts">
                <ButtonLink to="/members/$slug" params={{ slug: card.slug }} size="caps">
                  Learn more<span className="sr-only"> about {card.name}</span>
                </ButtonLink>
                <ButtonLink to={SAY_HI_HREF} variant="outline" size="caps">
                  Say hi<span className="sr-only"> to {card.name}</span>
                </ButtonLink>
              </div>
            </>
          )}
        </div>}
      </div>
    </article>
  );
}

/** Her uploaded business logo, small beside her work line, when she has one. */
export function BusinessLogo({ card }: { card: Pick<Card, "logo" | "business" | "name"> }) {
  if (!card.logo) return null;
  return <Img className="lex-logo" src={card.logo} alt={`${card.business || card.name} logo`} loading="lazy" decoding="async" />;
}

/** The empty seat (§2): a dashed card that asks for her constellation's ambassador. */
export function EmptySeatCard({ con, headingLevel = 3, className }: { con?: ConId; headingLevel?: 2 | 3; className?: string }) {
  const H = headingLevel === 2 ? "h2" : "h3";
  return (
    <article className={cn("lex-card lex-card--seat", className)} data-con={con}>
      <div className="lex-face">
        <p className="lex-tab">{con && <span>{conName(con)}</span>}<span className="lex-tab-no">Open seat</span></p>
        <div className="lex-polaroid" data-tilt="1"><div className="lex-photo lex-mat lex-mat--seat" aria-hidden><span>✦</span></div></div>
        <H className="lex-name">Your name here</H>
        <p className="lex-work">Ambassador wanted</p>
        <p className="lex-seat-copy">Two or three women who live here lead each constellation.</p>
        <ButtonLink to="/contact" size="caps" className="lex-seat-btn">Apply<span className="sr-only"> to lead {con ? conName(con) : "this constellation"}</span></ButtonLink>
      </div>
    </article>
  );
}

/** A sheet of cards: a grid on wide screens, a full-width swipeable row on a phone. */
export function CardDeck({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return <ul aria-label={label} className={cn("lex-deck", className)}>{React.Children.map(children, (c) => c && <li>{c}</li>)}</ul>;
}
