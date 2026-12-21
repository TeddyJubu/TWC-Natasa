// The member card (canvas .pf-card) and the sliding row it sits in (.pslide), one of each for every place that shows
// members: the constellation bands (Bands.tsx) and the home page's "The women behind the collective".
import type { ReactNode, RefObject } from "react";
import type { RosterMember } from "@/features/roster/queries";
import { starPath } from "@/app/star-chart";
import { ArrowButton, Img, TextLink, useScrollEnds } from "@/ui";
import { reduced } from "./reduced";

/** The founding badge's mark, as the Claude export draws it: a star with three trails. */
const ShootingStar = () => (
  <svg viewBox="0 0 30 20" aria-hidden><path d="M1.5 18.5C6 16.8 9.5 14.6 12.6 11.4M1.5 13.6C5 12.8 8 11.5 10.6 9.6M6.5 19.2C10 17.6 13 15.6 15.4 13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    <path d={starPath(18.5, 7.6, 6.6)} fill="currentColor" /></svg>
);

/** "Founding member" over her photo, here and on the member directory's cards: only ever from her profile's flag (members of 2026, migration 0085, or an admin). */
export const FoundingBadge = ({ as: As = "span" }: { as?: "span" | "figcaption" }) => <As className="twc-pf-card__badge"><ShootingStar />Founding member</As>;

/** One member, as the roster sends her. `H` is her name's element: a heading, or "p" where the cards come before their
 *  section's own heading. `id` and `hl` tie a band's card to her star. */
export function ProfileCard({ m, no, H, id, hl, signedOut }: { m: RosterMember; no: number; H: "h2" | "h3" | "p"; id?: string; hl?: boolean; signedOut: boolean }) {
  return (
    <article data-m={id} className={`twc-pf-card${hl ? " is-hl" : ""}`}>
      <H className="twc-pf-card__name">{breakFirst(m.name)}<sup>{String(no).padStart(2, "0")}</sup></H>
      <figure className="twc-pf-card__ph">
        <Img src={m.photo} alt={m.name} loading="lazy" decoding="async" draggable={false} />
        {m.founding && <FoundingBadge as="figcaption" />}
      </figure>
      {m.role && <p className="twc-pf-card__job">{m.role}{m.business && <span>{m.business}</span>}</p>}
      {m.line && <p className="twc-pf-card__desc">{m.line}</p>}
      <div className="twc-pf-card__foot">
        <span className="twc-pf-card__tag">{m.hood}</span>
        {m.industry && <span className="twc-pf-card__ind">{m.industry}</span>}
        {m.profile && <TextLink to="/members/$slug" params={{ slug: m.profile }} className="twc-hit" draggable={false}>View profile<span className="sr-only"> of {m.name}</span> <span aria-hidden>→</span></TextLink>}
        {signedOut && <TextLink to="/auth" className="twc-hit twc-pf-card__login" draggable={false}>Log in for more<span className="sr-only"> about {m.name}</span></TextLink>}
      </div>
    </article>
  );
}

/** A row of cards that slides: the arrows, a mouse's drag, touch and the keys. */
export function ProfileSlider({ ref, label, arrows, children }: { ref: RefObject<HTMLDivElement | null>; label: string; arrows: boolean; children: ReactNode }) {
  const ends = useScrollEnds(ref);
  const turn = (way: 1 | -1) => ref.current?.scrollBy({ left: way * ref.current.clientWidth * 0.8, behavior: reduced() ? "auto" : "smooth" });
  return (
    <div className="twc-pf">
      {arrows && <div className="twc-pf__head">
        <ArrowButton dir="prev" label="Previous profiles" end={ends.start} onClick={() => turn(-1)} />
        <ArrowButton dir="next" label="Next profiles" end={ends.end} onClick={() => turn(1)} />
      </div>}
      <div ref={ref} className="twc-pslide" tabIndex={0} role="region" aria-label={label} {...dragScroll}>{children}</div>
    </div>
  );
}

// The canvas sets a card's name on two lines: the first name, then the rest.
const breakFirst = (name: string) => { const i = name.indexOf(" "); return i < 0 ? name : <>{name.slice(0, i)}<br />{name.slice(i + 1)}</>; };

// Drag the profile slider with a mouse, as the canvas does (touch scrolls natively; the arrows and keys still work).
const drag = { el: null as HTMLElement | null, x0: 0, s0: 0, moved: false };
const dragScroll = {
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    Object.assign(drag, { el: e.currentTarget, x0: e.clientX, s0: e.currentTarget.scrollLeft, moved: false });
  },
  onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
    const el = drag.el, dx = e.clientX - drag.x0;
    if (!el) return;
    if (!drag.moved && Math.abs(dx) > 4) { drag.moved = true; el.classList.add("is-drag"); }
    if (drag.moved) el.scrollLeft = drag.s0 - dx;
  },
  onPointerUp: () => { drag.el?.classList.remove("is-drag"); drag.el = null; },
  onPointerLeave: () => { drag.el?.classList.remove("is-drag"); drag.el = null; },
};
