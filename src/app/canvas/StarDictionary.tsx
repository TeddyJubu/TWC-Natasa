// The Claude export's Star dictionary (owner's request, 2026-12-18: "add this part too" on /events), in its words: each
// constellation's sky name, then the club's other star words. Two definition lists beside the headline; styles in
// twc-public.css (.twc-dict).
import { CONSTELLATIONS } from "./constellations";

/** Each constellation's star name and the line after its full name, in the order of the bands. */
const SKY: Record<(typeof CONSTELLATIONS)[number]["short"], { star: string; line: string }> = {
  NB: { star: "Pleiades", line: "The Seven Sisters: our founding circle." },
  WQ: { star: "Lyra", line: "The lyre: makers, music and a fast-growing table." },
  SB: { star: "Cassiopeia", line: "The queen on her throne, at home on the stoop." },
  UP: { star: "Andromeda", line: "A whole galaxy of her own." },
  DT: { star: "Vega", line: "One of the brightest stars in the night sky." },
};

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
            <dt>{SKY[c.short].star}</dt>
            <dd>{c.full}. {SKY[c.short].line}</dd>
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
