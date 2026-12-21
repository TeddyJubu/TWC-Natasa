// The Claude export's Star dictionary (owner's request, 2026-12-18: "add this part too" on /events), in its words: each
// constellation's sky name (constellations.ts), then the club's other star words. Two definition lists beside the headline; styles in
// twc-public.css (.twc-dict). Each of the club's own words carries its small star-map symbol from the welcome email (owner's
// request, 2026-12-21), decorative: the word and its meaning say the same in text.
import { CONSTELLATIONS } from "./constellations";
import constellation from "@/assets/illustrations/dictionary/constellation.webp";
import star from "@/assets/illustrations/dictionary/star.webp";
import firstLight from "@/assets/illustrations/dictionary/first-light.webp";
import keeper from "@/assets/illustrations/dictionary/keeper.webp";
import brightStar from "@/assets/illustrations/dictionary/bright-star.webp";
import starCall from "@/assets/illustrations/dictionary/star-call.webp";
import morningOrbit from "@/assets/illustrations/dictionary/morning-orbit.webp";
import eveningOrbit from "@/assets/illustrations/dictionary/evening-orbit.webp";
import starMap from "@/assets/illustrations/dictionary/star-map.webp";
import brightestStar from "@/assets/illustrations/dictionary/brightest-star.webp";

const WORDS: [string, string, string][] = [
  ["Constellation", constellation, "Your neighborhood chapter"],
  ["Star", star, "A member"],
  ["First light", firstLight, "A founding member"],
  ["Keeper", keeper, "The ambassador who leads a constellation"],
  ["Bright star", brightStar, "A Business member, seen citywide"],
  ["Star call", starCall, "The monthly Constellation Zoom"],
  ["Morning orbit", morningOrbit, "A Coffee Connection"],
  ["Evening orbit", eveningOrbit, "A happy hour"],
  ["Star map", starMap, "The member directory"],
  ["Brightest star", brightestStar, "The member spotlight"],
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
      <dl className="twc-dict__list twc-dict__list--words">
        {WORDS.map(([word, symbol, meaning]) => (
          <div key={word}>
            <img src={symbol} alt="" width={44} height={44} className="twc-dict__symbol" />
            <dt>{word}</dt>
            <dd>{meaning}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
