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

/** Lower case, no accents or punctuation, single spaces, no leading "the"/"a"/"an", then the alias list. */
export function normalise(text: string): string {
  const plain = text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[.'’]/g, "")
    .replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/^(the|a|an)( |$)/, "");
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
