// Server-only: what the automation emails' new layout (email-automation-layout.ts) draws per reader and per email: the
// reader's own constellation (colour, number, name picture, seal) and the picture under the headline. The pictures are
// files in `public/email/`, served at APP_URL (so a mail client can fetch them; `pin-open.ts` leaves that folder open).
// The colours are the site's own (`CONSTELLATION_COLOURS`), never a second palette.
import type { ConId } from "@/features/directory/constellations";
import { isArtKey, type ArtKey } from "@/features/automations/art";
import { CONSTELLATION_COLOURS } from "@/features/mail/senders";

export type Hood = { number: string; name: string; place: string; colour: string; nameImage: string; nameWidth: number; seal: string; slug: string };

/** The five constellations as the designed emails draw them (the design's `constellations.json`). */
export const HOODS: Record<ConId, Hood> = {
  nb: { slug: "north-brooklyn", number: "Nº1", name: "Pleiades", place: "North Brooklyn Women Collective", colour: CONSTELLATION_COLOURS.nb, nameImage: "name-north-brooklyn.png", nameWidth: 287, seal: "seal-north-brooklyn.png" },
  wq: { slug: "western-queens", number: "Nº2", name: "Lyra", place: "Western Queens Women’s Collective", colour: CONSTELLATION_COLOURS.wq, nameImage: "name-western-queens.png", nameWidth: 302, seal: "seal-western-queens.png" },
  sb: { slug: "brownstone-brooklyn", number: "Nº3", name: "Cassiopeia", place: "Brownstone Brooklyn Women’s Collective", colour: CONSTELLATION_COLOURS.sb, nameImage: "name-brownstone-brooklyn.png", nameWidth: 354, seal: "seal-brownstone-brooklyn.png" },
  uptown: { slug: "uptown-manhattan", number: "Nº4", name: "Andromeda", place: "Uptown Manhattan Women’s Collective", colour: CONSTELLATION_COLOURS.uptown, nameImage: "name-uptown-manhattan.png", nameWidth: 326, seal: "seal-uptown-manhattan.png" },
  downtown: { slug: "downtown-manhattan", number: "Nº5", name: "Vega", place: "Downtown Manhattan Women’s Collective", colour: CONSTELLATION_COLOURS.downtown, nameImage: "name-downtown-manhattan.png", nameWidth: 353, seal: "seal-downtown-manhattan.png" },
};
/** The neighborhood's name as the seal's alt text says it ("North Brooklyn"). */
export const HOOD_NEIGHBORHOOD: Record<ConId, string> = { nb: "North Brooklyn", wq: "Western Queens", sb: "Brownstone Brooklyn", uptown: "Uptown Manhattan", downtown: "Downtown Manhattan" };

export type Art = { file: string; width: number; height: number; alt: string };
/** The pictures an email can carry under its headline; the builder offers them for an email written there. */
export const ARTS = {
  "your-photo": { file: "art-your-photo.png", width: 600, height: 340, alt: "Two members in round frames, and between them a dashed round frame marked You." },
  "three-things": { file: "art-three-things.png", width: 600, height: 340, alt: "A star map. Three stars, your photo, your Lexicon and the directory, are joined by lines to an orange star marked You." },
  "already-here": { file: "art-already-here.png", width: 600, height: 340, alt: "A star map. An orange star marked You is joined to the stars around it." },
  "on-the-map": { file: "art-on-the-map.png", width: 600, height: 340, alt: "A star map. The other stars are joined; an orange outline marked You is not on the map yet." },
  "come-along": { file: "art-come-along.png", width: 600, height: 340, alt: "A morning sun and an evening moon, joined by a line of stars." },
  "a-little-more": { file: "art-a-little-more.png", width: 600, height: 340, alt: "A star with dotted lines to your role, your business, your neighborhood and your Lexicon." },
  "you-and-her": { file: "art-you-and-her.png", width: 600, height: 215, alt: "Two stars joined by a dashed line, marked You and her." },
  "map-three": { file: "art-map-three.png", width: 600, height: 488, alt: "Map No. III. An orange star marked You has just been joined to the constellation." },
} as const satisfies Record<ArtKey, Art>;
export { isArtKey, type ArtKey };

/**
 * How the designed emails' own subjects read as a headline (an italic word, a line under it) and which picture they
 * carry, so the saved drafts need no change: a subject that matches is drawn as designed, any other as its subject in
 * plain type with the picture its step chose (`EmailConfig.art`), if any. `name` is the reader's first name in the two
 * subjects that carry it.
 */
export type Headline = { html: (name: string) => string; under?: string; art: ArtKey };
const RULES: { test: RegExp; make: (m: RegExpExecArray) => Headline }[] = [
  { test: /^Your profile is active: three things to do first$/, make: () => ({ html: () => "Your profile is <i>active</i>", under: "Three things to do first", art: "three-things" }) },
  { test: /^Your member profile is active: three things to do first$/, make: () => ({ html: () => "Your member profile is <i>active</i>", under: "Three things to do first", art: "already-here" }) },
  { test: /^Add a photo, so members know it’s you$/, make: () => ({ html: () => "Add a photo, so members know it’s <i>you</i>", art: "your-photo" }) },
  { test: /^Let other members find you$/, make: () => ({ html: () => "Let other members <i>find</i> you", art: "on-the-map" }) },
  { test: /^Come and meet the other members$/, make: () => ({ html: () => "Come and <i>meet</i> the other members", art: "come-along" }) },
  { test: /^Your profile is missing a photo$/, make: () => ({ html: () => "Your profile is missing a <i>photo</i>", art: "your-photo" }) },
  { test: /^Your profile could say a little more$/, make: () => ({ html: () => "Your profile could say a little <i>more</i>", art: "a-little-more" }) },
  { test: /^Welcome, ([\p{L}\p{M}'’.-]+)$/u, make: (m) => ({ html: () => `<i>Welcome,</i> ${m[1]}`, art: "map-three" }) },
  { test: /^See you there, ([\p{L}\p{M}'’.-]+)$/u, make: (m) => ({ html: () => `See you <i>there,</i> ${m[1]}`, art: "you-and-her" }) },
];
/** The designed headline for a (filled-in, plain) subject, or undefined. The name part comes back escaped by the caller. */
export function headlineOf(subject: string, esc: (s: string) => string): Headline | undefined {
  for (const r of RULES) {
    const m = r.test.exec(subject.trim());
    if (m) {
      const made = r.make(m.map((p, i) => (i === 0 ? p : esc(p))) as unknown as RegExpExecArray);
      return made;
    }
  }
  return undefined;
}
