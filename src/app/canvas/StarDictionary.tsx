// The Star dictionary, as the owner's design of 2026-12-22 draws it: a headline beside two ruled definition lists. The left one
// gives each constellation its round seal, its neighbourhood, its star's name and the line about the woman it stands for
// (constellations.ts); the right one the club's ten words, each with its small line symbol. The seals are the
// owner's artwork and the symbols inline SVG (dictionary-art.tsx), decorative: the words say the same. Styles in twc-public.css (.twc-dict).
import { CONSTELLATIONS } from "./constellations";
import { Seal, WordSymbol } from "./dictionary-art";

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
        <h2 id="dictionary-title" className="twc-h3">Our star <i>dictionary</i></h2>
        <p className="twc-lede">We have our own language too, and every word has its own sign. You will see these words on the website and in our invitations.</p>
      </div>
      <dl className="twc-dict__list twc-dict__list--sky">
        {CONSTELLATIONS.map((c) => (
          <div key={c.short}>
            <dt><span className="twc-dict__badge"><Seal short={c.short} /></span><b>{c.name}</b><span className="twc-dict__star">{c.star}</span></dt>
            <dd>{c.sky}</dd>
          </div>
        ))}
      </dl>
      <dl className="twc-dict__list twc-dict__list--words">
        {WORDS.map(([word, meaning]) => (
          <div key={word}>
            <dt><span className="twc-dict__ic"><WordSymbol word={word} /></span>{word}</dt>
            <dd>{meaning}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
