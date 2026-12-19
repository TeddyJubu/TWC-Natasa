// The Claude export's Star dictionary (owner's request, 2026-12-18: "add this part too" on /events), in its words: each
// constellation's sky name (constellations.ts), then the club's other star words. Two definition lists beside the headline; styles in
// twc-public.css (.twc-dict).
import { CONSTELLATIONS } from "./constellations";

const WORDS: [string, string][] = [
  ["Constellation", "Your neighborhood chapter"],
  ["Star", "A member"],
  ["First light", "A founding member"],
  ["Keeper", "The ambassador who leads a constellation"],
  ["Bright star", "A Business member, seen citywide"],
  ["Star call", "The monthly Constellation Zoom"],
  ["Morning orbit", "A Coffee Connection"],
  ["Evening orbit", "A happy hour"],
  ["Star map", "The member directory"],
  ["Brightest star", "The member spotlight"],
];

export function StarDictionary() {
  return (
    <section aria-labelledby="dictionary-title" className="twc-dict">
      <div className="twc-dict__head">
        <span className="twc-eyebrow text-sb-ink!">Star dictionary</span>
        <h2 id="dictionary-title" className="twc-h3">The language of <i>the Collective</i></h2>
        <p className="twc-lede">Each chapter is named after a constellation linked to a woman in the sky.</p>
      </div>
      <dl className="twc-dict__list twc-dict__list--sky">
        {CONSTELLATIONS.map((c) => (
          <div key={c.short}>
            <dt>{c.star}</dt>
            <dd>{c.full}. {c.sky}</dd>
          </div>
        ))}
      </dl>
      <dl className="twc-dict__list">
        {WORDS.map(([word, meaning]) => (
          <div key={word}>
            <dt>{word}</dt>
            <dd>{meaning}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
