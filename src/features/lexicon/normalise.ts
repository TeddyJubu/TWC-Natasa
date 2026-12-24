// Deterministic matching for "You both" and "Me too" (spec §5.1, §5.2, §11): each structured answer becomes a few
// normalised keys, and two members share an answer when they share a key. Never AI, never fuzzy: case, accents,
// punctuation, a leading article and a short list of aliases are all it forgives.
import { PROMPTS, type AnswerValue, type Place, type PromptId } from "./prompts";

const ALIASES: Record<string, string> = {
  nyc: "new york", "new york city": "new york", "new york ny": "new york", manhattan: "new york",
  usa: "united states", us: "united states", "united states of america": "united states", america: "united states",
  uk: "united kingdom", "great britain": "united kingdom", britain: "united kingdom",
  la: "los angeles", sf: "san francisco",
};

/** Hebrew and Arabic vowel points (written or left out at will), and what only joins or styles an emoji. */
const OPTIONAL_MARKS = /[\u05b0-\u05bd]|\u05bf|\u05c1|\u05c2|\u05c7|\u0640|[\u064b-\u0652]|\u0670|[\u200b-\u200d]|[\u20d0-\u20ff]|[\ufe00-\ufe0f]/g;

/**
 * Lower case, no accents or punctuation, single spaces, no leading "the"/"a"/"an", then the alias list. An accent is one
 * on a Latin or Greek letter; elsewhere a mark is part of the word (Bengali and Hindi vowels, Japanese が, Cyrillic й)
 * and stays, but for the optional vowel points of Arabic and Hebrew. Emoji and what modifies them are punctuation.
 */
export function normalise(text: string): string {
  const plain = text.normalize("NFKD").replace(/([\p{Script=Latin}\p{Script=Greek}])[\u0300-\u036f]+/gu, "$1")
    .replace(/([\u0435\u0415])\u0308/g, "$1") // Russian ё is written е as often as not
    .replace(OPTIONAL_MARKS, "")
    .toLowerCase().normalize("NFC").replace(/[.'’]/g, "")
    .replace(/&/g, " and ").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim().replace(/^(the|a|an)( |$)/, "");
  return ALIASES[plain] ?? plain;
}

/** A match key and the words that name it in "You both …". */
export type MatchKey = { key: string; shown: string };

const placeKeys = (p: Place): MatchKey[] => {
  const out: MatchKey[] = [];
  const place = normalise(p.place);
  const country = p.country ? normalise(p.country) : "";
  // A place is told apart by its country when she gave one: Springfield, USA is not Springfield, Zimbabwe.
  if (place) out.push({ key: country && country !== place ? `place:${place}|${country}` : `place:${place}`, shown: p.place.trim() });
  if (country && country !== place) out.push({ key: `country:${country}`, shown: p.country!.trim() });
  return out;
};

/** The keys an answer matches on; a prompt with no "You both" wording is never matched. */
export function matchKeys(prompt: PromptId, value: AnswerValue): MatchKey[] {
  if (!PROMPTS[prompt].both && !PROMPTS[prompt].meToo) return [];
  let keys: MatchKey[];
  switch (value.kind) {
    case "place": keys = placeKeys(value); break;
    case "places": keys = value.places.flatMap(placeKeys); break;
    case "name": keys = [{ key: `name:${normalise(value.name)}`, shown: value.name.trim() }]; break;
    case "title": keys = [{ key: `title:${normalise(value.title)}`, shown: value.title.trim() }]; break;
    case "line": keys = [{ key: `line:${normalise(value.text)}`, shown: value.text.trim() }]; break;
    default: keys = [];
  }
  const seen = new Set<string>();
  return keys.filter((k) => !/:$/.test(k.key) && !seen.has(k.key) && (seen.add(k.key), true));
}
