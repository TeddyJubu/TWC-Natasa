// The design canvas's five constellation bands (docs/design-canvas/, bands(); the prototype's words and extras, owner,
// 2026-12-16), shared by `/` and `/constellations`: a native <details> folder whose white sheet holds the words, her
// constellation's status and the star key, the star chart and the sliding profile cards. Members and
// the leads' names come only from the roster (rosterQuery: real data that never enters this public repository; a
// visitor gets members only past the preview's PIN). Every member it shows has a card, so each of her chart's sparks is a named one. Only a
// constellation not yet live draws open seats; a live one with no members to show (the roster loading, hidden, or
// naming nobody there) has no card row at all. "View profile" is on a card only when the server sent her page's address;
// a signed-out visitor gets "Log in for more" instead. "Founding member" is the flag an admin set, never assumed.
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { viewerQuery } from "@/features/members/queries";
import { rosterQuery, type RosterMember } from "@/features/roster/queries";
import { JoinButton } from "@/app/layout/twc";
import { StarChart } from "@/app/StarChart";
import { CONSTELLATIONS } from "./constellations";
import { ArrowButton, ButtonLink, DisclosureMark, Img, TextLink, useScrollEnds } from "@/ui";

type Con = (typeof CONSTELLATIONS)[number];
/** Each band's join-form area: "Join <constellation>" opens the join flow with it already chosen (Tiers spec §6). */
const JOIN_AREA: Record<Con["short"], string> = { NB: "north-brooklyn", WQ: "queens", SB: "brownstone-brooklyn", UP: "uptown-manhattan", DT: "downtown-manhattan" };

/** `cardHeading`: the profile cards' name level, one below the section's own heading (h3 under an h2, h2 under the h1). */
export function Bands({ cardHeading = "h3" }: { cardHeading?: "h2" | "h3" }) {
  const roster = useQuery(rosterQuery).data;
  const signedOut = useQuery(viewerQuery).data?.signedIn === false;
  const focus = useBandFocus();
  return (
    <div className="twc-cbands">
      {CONSTELLATIONS.map((c, i) => (
        <Band key={c.short} c={c} no={i + 1} H={cardHeading} lead={roster?.leads[c.short]} focus={focus} signedOut={signedOut}
          members={(roster?.members ?? []).filter((m) => m.constellation === c.short && !m.founder)} />
      ))}
    </div>
  );
}

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// One clock for a band's motion: the sheet's CSS (--band-dur, --band-ease in twc-sections.css) and the page's glide.
const OPEN_MS = 760, CLOSE_MS = 560;
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

/** Moves the page by `step(k)` px each frame while k eases 0 → 1. The reader's own scroll, touch or key stops it. */
let stopGlide = () => {};
function glide(ms: number, step: (k: number) => number) {
  stopGlide();
  const t0 = performance.now(), own = new AbortController();
  let frame = 0;
  stopGlide = () => { cancelAnimationFrame(frame); own.abort(); };
  for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) window.addEventListener(type, stopGlide, { passive: true, signal: own.signal });
  const tick = () => {
    const t = Math.min(1, (performance.now() - t0) / ms);
    window.scrollBy({ top: step(ease(t)), behavior: "instant" });
    if (t < 1) frame = requestAnimationFrame(tick); else stopGlide();
  };
  frame = requestAnimationFrame(tick);
}

/**
 * One band at a time takes the screen (owner's request, 2026-11-30): opening a band folds any other and brings it up to
 * sit just under the header (the page's `scroll-padding-top`, `--twc-header-h` in twc.css, read each frame since the
 * header turns compact on the way, on every width). Closing it goes back to where the page was before the first
 * band opened. The glide steers by the band's own place each frame, so another sheet folding above it, or the page
 * growing under it, never makes it jump. Reduced motion: all of it at once.
 */
function useBandFocus() {
  const before = useRef<number | null>(null); // scrollY before the first band opened
  const quiet = useRef(new WeakSet<HTMLDetailsElement>()); // bands this code closed itself: their toggle is no request
  useEffect(() => () => stopGlide(), []);

  // The place to go back to is kept until every band has closed, so a band reopened while it folds keeps it.
  const forget = (list: Element | null) => { if (!list?.querySelector("details[open]")) before.current = null; };
  const shut = (d: HTMLDetailsElement) => { delete d.dataset.closing; quiet.current.add(d); d.open = false; forget(d.parentElement); };
  // WebKit hides a closing <details> at once, so a band stays `open` while its sheet folds (data-closing).
  const fold = (d: HTMLDetailsElement) => {
    if (reduced()) shut(d);
    else if (!d.dataset.closing) d.dataset.closing = String(window.setTimeout(() => shut(d), CLOSE_MS));
  };
  const unfold = (d: HTMLDetailsElement) => { clearTimeout(Number(d.dataset.closing)); delete d.dataset.closing; };
  const opened = (list: Element | null) => [...(list?.querySelectorAll<HTMLDetailsElement>("details[open]:not([data-closing])") ?? [])];

  const takeScreen = (el: HTMLDetailsElement) => {
    before.current ??= window.scrollY;
    opened(el.parentElement).forEach((d) => { if (d !== el) fold(d); });
    if (reduced()) {
      const land = () => el.scrollIntoView?.({ block: "start", behavior: "auto" });
      land();
      // The jump can shrink the header, and with it the place to stop at: once it has, land again.
      requestAnimationFrame(() => requestAnimationFrame(() => { if (el.open) land(); }));
      return;
    }
    const top = () => el.getBoundingClientRect().top, from = top();
    const to = () => (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0) + (parseFloat(getComputedStyle(el).scrollMarginTop) || 0);
    glide(OPEN_MS, (k) => top() - (from + (to() - from) * k));
  };
  const goBack = (list: Element | null) => {
    const y = before.current;
    if (opened(list).length || y === null) return;
    forget(list);
    if (reduced()) { window.scrollTo({ top: y, behavior: "auto" }); return; }
    const from = window.scrollY;
    glide(CLOSE_MS, (k) => from + (y - from) * k - window.scrollY);
  };

  return {
    onToggle: (el: HTMLDetailsElement) => {
      // A close this code made is no request, unless she reopened it before its toggle event arrived.
      if (quiet.current.delete(el) && !el.open) return;
      if (el.open) takeScreen(el); else goBack(el.parentElement);
    },
    /** A click on an open band folds it; on a folding one, opens it again. Opening is the browser's own. */
    onTab: (e: React.MouseEvent<HTMLElement>) => {
      const d = e.currentTarget.parentElement as HTMLDetailsElement;
      if (!d.open || reduced()) return;
      e.preventDefault();
      if (d.dataset.closing) { unfold(d); takeScreen(d); } else { fold(d); goBack(d.parentElement); }
    },
  };
}

/** The founding badge's mark: a star with three trails. */
const ShootingStar = () => (
  <svg viewBox="0 0 30 22" aria-hidden><path d="M20 1l2.2 5.2 5.6.5-4.2 3.7 1.3 5.5-4.9-2.9-4.8 2.9 1.2-5.5-4.2-3.7 5.6-.5z" fill="currentColor" />
    <path d="M12.5 10.5L2 16M14 14.5L4.5 19.5M15.5 17.5L9 21" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
);

/** One constellation (canvas bands()): a native <details> folder whose sheet holds the words, the star chart and the
 *  sliding profile cards; a member's spark and card light up together (data-m), and a spark shows her card. */
function Band({ c, no, lead, members, H, focus, signedOut }: { c: Con; no: number; H: "h2" | "h3"; lead?: string; members: RosterMember[]; focus: ReturnType<typeof useBandFocus>; signedOut: boolean }) {
  const [hl, setHl] = useState<string | null>(null);
  const slider = useRef<HTMLDivElement>(null);
  const ends = useScrollEnds(slider);
  const ids = members.map((_, i) => `${c.short.toLowerCase()}-${String(i + 1).padStart(2, "0")}`);
  const behavior = (): ScrollBehavior => (reduced() ? "auto" : "smooth");
  // A star shows her card: the slider turns to it and the page brings it into view (it sits below the chart).
  const show = (id: string) => {
    setHl(id);
    const el = slider.current, card = el?.querySelector<HTMLElement>(`[data-m="${id}"]`);
    if (el && card) {
      el.scrollTo?.({ left: card.offsetLeft - el.offsetLeft - 8, behavior: behavior() });
      el.scrollIntoView?.({ block: "nearest", behavior: behavior() });
    }
  };
  const by = lead ?? c.led; // "" (a lead who hasn't agreed to be named) draws no line
  const seats = c.live ? 0 : c.seat?.open ?? 0;
  const cards = members.length ? members.length + 1 : seats; // her members and "More members", or the open seats
  return (
    <details className={`twc-cband ${c.field}`} onToggle={(e) => focus.onToggle(e.currentTarget)}>
      <summary onClick={focus.onTab}>
        <span className="twc-cband__no" aria-hidden="true">Nº{no}<b>{c.short}</b></span>
        <span className="twc-cband__name">{c.full}</span>
        <span className="twc-cband__st">{c.status}<DisclosureMark look="plus" className="twc-cband__cue" /></span>
      </summary>
      <div className="twc-cband__more" onMouseOver={(e) => setHl((e.target as Element).closest<HTMLElement>("[data-m]")?.dataset.m ?? null)} onMouseLeave={() => setHl(null)}>
        <div>
          {c.head && <p className="twc-cband__head">{c.head}</p>}
          <p className="body">{c.body}</p>
          {c.live
            ? <JoinButton area={JOIN_AREA[c.short]} arrow={false}>Join {c.name}</JoinButton>
            : <span className="twc-cband__acts">
                <JoinButton area={JOIN_AREA[c.short]} arrow={false}>Join {c.name}</JoinButton>
                {c.news && <ButtonLink to="/" hash="letter" variant="outline">Get launch news</ButtonLink>}
                <ButtonLink to="/contact" variant="outline">Apply to lead it</ButtonLink>
              </span>}
        </div>
        <div className="twc-cband__chart">
          <StarChart id={c.short} name={c.name} hoods={c.hoods} live={c.live} hl={hl} onPick={show} seatNote={c.seat?.role === "Ambassador" ? "ambassador wanted" : undefined}
            members={members.map((m, i) => ({ id: ids[i], name: m.name, hood: m.hood, job: [m.role, m.business].filter(Boolean).join(" · "), card: true }))} />
        </div>
        {cards > 0 && <div className="twc-pf">
          {cards > 1 && <div className="twc-pf__head">
            <ArrowButton dir="prev" label="Previous profiles" end={ends.start} onClick={() => slider.current?.scrollBy({ left: -slider.current.clientWidth * 0.8, behavior: behavior() })} />
            <ArrowButton dir="next" label="Next profiles" end={ends.end} onClick={() => slider.current?.scrollBy({ left: slider.current.clientWidth * 0.8, behavior: behavior() })} />
          </div>}
          <div ref={slider} className="twc-pslide" tabIndex={0} role="region" aria-label={`${c.name} member profiles`} {...dragScroll}>
            {members.map((m, i) => (
              <article key={ids[i]} data-m={ids[i]} className={`twc-pf-card${hl === ids[i] ? " is-hl" : ""}`}>
                <H className="twc-pf-card__name">{breakFirst(m.name)}<sup>{String(i + 1).padStart(2, "0")}</sup></H>
                <figure className="twc-pf-card__ph">
                  <Img src={m.photo} alt={m.name} loading="lazy" decoding="async" draggable={false} />
                  {m.founding && <figcaption className="twc-pf-card__badge"><ShootingStar />Founding member</figcaption>}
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
            ))}
            {members.length > 0 ? (
              <article className="twc-pf-card is-open">
                <H className="twc-pf-card__name">More<br />members<sup aria-hidden>+</sup></H>
                <figure className="twc-pf-card__ph" aria-hidden><span>+</span></figure>
                <p className="twc-pf-card__line">More {c.name} members are joining. Profiles are added as they finish their headshots.</p>
                <div className="twc-pf-card__foot"><span className="twc-pf-card__tag">Coming soon</span></div>
              </article>
            ) : Array.from({ length: seats }, (_, i) => i + 1).map((n) => (
              <article key={n} className="twc-pf-card is-open">
                <H className="twc-pf-card__name">Your<br />name here<sup>0{n}</sup></H>
                <figure className="twc-pf-card__ph" aria-hidden><span>☆</span></figure>
                <p className="twc-pf-card__line">Every constellation is led by two or three women who live there. This seat is open.</p>
                <div className="twc-pf-card__foot"><span className="twc-pf-card__tag">{c.seat!.role}</span></div>
              </article>
            ))}
          </div>
        </div>}
        <div className="twc-cband__facts">
          <p className="twc-meta">Status<br />{c.status}</p>
          {by && <p className="twc-meta">Led by<br />{by}</p>}
          <p className="twc-cband__key">
            <span><b aria-hidden>★</b> Neighborhood</span> <span><b aria-hidden>✦</b> Member</span>{!c.live && <> <span><b aria-hidden>☆</b> Open seat</span></>}
          </p>
        </div>
      </div>
    </details>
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
