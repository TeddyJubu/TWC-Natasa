// The Lexicon member card (Nataša's spec §2): a page from the Collective's friendship book. The front is her
// constellation's tab with her star number, the polaroid, her name in the italic serif, her work, her neighborhood
// pill, her "Currently" line in handwriting and up to three washi stickers; the back is three lexicon answers she
// picked, her "Looking for" line and Learn more / Say hi. It turns over on hover (a fine pointer), on a tap and from
// the keyboard; under reduced motion it swaps faces without turning. The face out of sight is inert, so neither a
// screen reader nor Tab reaches it. Only what the payload carries is drawn: an empty field is dropped.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { cn, initials } from "@/index";
import { JoinButton } from "@/app/layout/twc";
import { conName } from "./constellations";
import type { ConId, LexiconCard as Card } from "./lexicon-shape";

/** The contact path members have today: a note to the team, who make the introduction (no direct messages yet). */
export const SAY_HI_HREF = "/contact";

export type CardVersion = "member" | "visitor";

export interface LexiconCardProps {
  card: Card;
  /** "visitor": front only, the back invites her to join (built for the owner's switch; no page shows it yet). */
  version?: CardVersion;
  /** The slightly bigger card an ambassador gets on her constellation's page (only drawn for an ambassador). */
  lead?: boolean;
  /** Heading level of her name, so a card sits under the page's own headings. */
  headingLevel?: 2 | 3;
  className?: string;
}

/** A small, steady tilt from her number, so a sheet of cards looks pinned by hand and never reshuffles. */
const tiltOf = (n: number) => String(((n % 5) + 5) % 5);

const first = (name: string) => name.trim().split(/\s+/)[0] || name;

/** Washi stickers: only badges the data carries, Founding and Ambassador (admin-set; §7's other rules are phase 2). */
export function stickersOf(card: Card): string[] {
  return [card.founding && "Founding", card.ambassador && "Ambassador"].filter((s): s is string => !!s).slice(0, 3);
}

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
      {card.image ? (
        <div className="twc-film lex-photo">
          <img src={card.image} alt={card.imageAlt ?? ""} sizes={sizes} loading={eager ? "eager" : "lazy"} decoding="async" />
        </div>
      ) : (
        <div className="lex-photo lex-mat" aria-hidden><span>{initials(card.name)}</span></div>
      )}
    </figure>
  );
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

/** One member's card, front and back. */
export function LexiconCard({ card, version = "member", lead = false, headingLevel = 3, className }: LexiconCardProps) {
  const [flipped, setFlipped] = React.useState(false);
  const focusTo = React.useRef<"front" | "back" | null>(null);
  const frontTurn = React.useRef<HTMLButtonElement>(null);
  const backTurn = React.useRef<HTMLButtonElement>(null);
  const hoverTimer = React.useRef<number | undefined>(undefined);
  const H = headingLevel === 2 ? "h2" : "h3";
  const business = card.tier === "business";
  const work = [card.role, card.business].filter(Boolean).join(" · ");
  const stickers = stickersOf(card);
  const visitor = version === "visitor";
  const { answers, lookingFor, promotion } = card.back;
  const name = first(card.name);

  React.useEffect(() => {
    if (!focusTo.current) return;
    (focusTo.current === "back" ? backTurn : frontTurn).current?.focus();
    focusTo.current = null;
  }, [flipped]);
  React.useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  const turn = (to: boolean, focus: boolean) => {
    window.clearTimeout(hoverTimer.current);
    if (focus) focusTo.current = to ? "back" : "front";
    setFlipped(to);
  };
  // Hover turns it only for a fine pointer, after a short pause so sweeping across a sheet doesn't spin every card.
  const hover = (to: boolean) => (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse" || !window.matchMedia?.(hoverQuery).matches) return;
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setFlipped(to), to ? 140 : 60);
  };

  return (
    <article
      className={cn("lex-card", lead && card.ambassador && "lex-card--lead", business && "lex-card--business", className)}
      data-con={card.constellation}
      data-flipped={flipped || undefined}
      aria-label={card.name}
      onPointerEnter={hover(true)}
      onPointerLeave={hover(false)}
    >
      <div className="lex-inner">
        <div className="lex-face lex-front" inert={flipped}>
          <Tab con={card.constellation} number={card.catalogueNumber} ambassador={card.ambassador} />
          {business && <span className="lex-ribbon" role="img" aria-label="Business member"><span aria-hidden>★</span></span>}
          <Stickers items={stickers} />
          <Polaroid card={card} sizes={lead ? "300px" : "240px"} />
          <H className="lex-name">{card.name}</H>
          {work && <p className="lex-work">{work}</p>}
          {(card.neighborhood || card.starFull) && (
            <p className="lex-meta">
              {card.neighborhood && <span className="lex-pill">{card.neighborhood}</span>}
              {card.starFull && <FullStar />}
            </p>
          )}
          {card.currently && <p className="lex-currently"><span>Currently:</span> {card.currently}</p>}
          <button
            ref={frontTurn}
            type="button"
            className="lex-turn"
            aria-label={visitor ? `Turn ${name}’s card over` : `Read ${name}’s lexicon`}
            onClick={() => turn(true, true)}
          >
            <span aria-hidden>Turn over ↻</span>
          </button>
        </div>

        <div
          className="lex-face lex-back"
          inert={!flipped}
          onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); turn(false, true); } }}
        >
          <Tab con={card.constellation} number={card.catalogueNumber} ambassador={card.ambassador} />
          <button ref={backTurn} type="button" className="lex-turnback" aria-label={`Turn ${name}’s card back`} onClick={() => turn(false, true)}>
            <span aria-hidden>↺</span>
          </button>
          {visitor ? (
            <div className="lex-invite">
              <p className="lex-back-title">{name}’s lexicon</p>
              <p>Members read each other’s answers, what they’re looking for and how to say hi.</p>
              <JoinButton className="twc-btn--sm">Join to read more</JoinButton>
            </div>
          ) : (
            <>
              <p className="lex-back-title">{name}’s lexicon</p>
              {answers.length > 0 && (
                <dl className="lex-answers">
                  {answers.slice(0, 3).map((a) => (
                    <div key={a.prompt}><dt>{a.label}</dt><dd>{a.text}</dd></div>
                  ))}
                </dl>
              )}
              {business && promotion && <p className="lex-promo"><span>Now</span> {promotion}</p>}
              {lookingFor && <p className="lex-looking"><span>Looking for</span> {lookingFor}</p>}
              <div className="lex-acts">
                <Link to="/members/$slug" params={{ slug: card.slug }} className="twc-btn twc-btn--sm">
                  Learn more<span className="sr-only"> about {card.name}</span>
                </Link>
                <Link to={SAY_HI_HREF} className="twc-btn twc-btn--sm twc-btn--outline">
                  Say hi<span className="sr-only"> to {card.name}</span>
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    </article>
  );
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
        <Link to="/contact" className="twc-btn twc-btn--sm lex-seat-btn">Apply<span className="sr-only"> to lead {con ? conName(con) : "this constellation"}</span></Link>
      </div>
    </article>
  );
}

/** A sheet of cards: a grid on wide screens, a full-width swipeable row on a phone. */
export function CardDeck({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return <ul aria-label={label} className={cn("lex-deck", className)}>{React.Children.map(children, (c) => c && <li>{c}</li>)}</ul>;
}
