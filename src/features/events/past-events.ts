// The club's events from before its calendar (Cal), or never entered there: history, kept as plain data so the Past tab
// on /events shows them whether or not Cal answers. Nothing here can be RSVP'd to, and only that tab reads it: never the
// calendar feed, the sitemap or the page's structured data (past-events.test.ts). The list and its flyers are the owner's
// approved prototype, each entry checked against its flyer (2026-12-14). The repo is public, so a person is named only
// where the club's own flyer names her, and an event whose flyer showed members' faces on a call has no flyer.
import { constellationName, placeName } from "@/app/canvas/program";
import { CANVAS_KINDS } from "@/features/cal/event-state";
import { dayKey, wallToIso } from "@/features/cal/time";
import type { CalEvent } from "@/features/cal/types";

const ZONE = "America/New_York";
const AREA = { nb: "North Brooklyn", wq: "Western Queens" } as const;
const FLYERS = import.meta.glob<string>("@/assets/photography/flyers/*.webp", { eager: true, import: "default" });
const flyerSrc = new Map(Object.entries(FLYERS).map(([path, src]) => [path.slice(path.lastIndexOf("/") + 1, -".webp".length), src]));
/** Flyers far from the card's 4:5, shown whole on white; the rest fill it, losing a sliver of their edge at most. */
const WHOLE = new Set(["aug-zoom", "bookclub-theone", "first-happyhour", "halloween", "july-zoom", "may-zoom", "nov-zoom", "sept-zoom", "wq-nov-zoom", "wq-zoom"]);

type Kept = {
  /** New York's clock: the day and the start, then the end when one was announced. */
  start: string; end?: string; area: keyof typeof AREA; name: string; where: string; note?: string;
  /** The file in src/assets/photography/flyers, and what the flyer shows (its facts are the card's own text). */
  flyer?: [file: string, alt: string];
};

const KEPT: readonly Kept[] = [
  { start: "2026-12-11T09:00", end: "11:00", area: "nb", name: "Women Who Make It Work: Space, Calm & Backup", where: "Blue Panda Office Spaces · 134 Broadway, 4th floor, Williamsburg", note: "A North Brooklyn business coffee with founders Joanna DeGroot Nichols (Lucent Healing), Dr. Paula Madrid (Blue Panda Office Spaces) and Andrea Martinez (Your Right Hand)", flyer: ["make-it-work", "Flyer with an orange coffee cup over portraits of the three founders"] },
  { start: "2026-12-11T09:00", area: "wq", name: "WQWC | Coffee + Connections", where: "Melting Cups · 43-45 40th St, Sunnyside", note: "Our monthly Western Queens coffee meetup", flyer: ["wq-coffee", "Flyer painted in watercolor: a pink kettle, an espresso handle, coffee beans and a goose holding a cup"] },
  { start: "2026-12-09T12:30", end: "13:30", area: "wq", name: "WQWC | Monthly Zoom: Grounded, Aligned & Supported", where: "Online · Zoom", note: "A collective reset with special guest Leora Edut of Goddess On The Go · members only", flyer: ["wq-zoom", "Flyer in lilac and pink with a portrait of Leora Edut, eyes closed and hands together"] },
  { start: "2026-11-29T12:00", end: "18:00", area: "nb", name: "The Leftovers Club: A Creative Community Gathering", where: "Velma Vintage · 91 N 1st St, Williamsburg", note: "Create, connect & give back · art workshop and donations for the Women’s Prison Association and St. Mary’s · with Color Outside the Lines Collective", flyer: ["leftovers-club", "Flyer with hands around a table covered in paint, paper and craft scraps"] },
  { start: "2026-11-23T18:00", end: "19:30", area: "nb", name: "Klara and the Sun | NBWC Bookclub Episode #2", where: "Mya & Brooklyn Coffee & Bakery · 46 Roebling St, Williamsburg", note: "Our second book club, on Kazuo Ishiguro’s Klara and the Sun · with Lisa Landon", flyer: ["bookclub-klara", "Flyer like an old paperback: a girl drawn in a grid of panels, with red blocks and a low sun"] },
  { start: "2026-11-19T17:30", area: "wq", name: "WQWC: More Than Just Networking", where: "The Lowery Bar & Kitchen · 43-02 43rd Ave, Sunnyside", note: "A casual networking happy hour at a woman-owned bar", flyer: ["wq-happyhour", "Flyer in deep plum with cocktails on a wooden board by candlelight"] },
  { start: "2026-11-19T12:00", end: "13:30", area: "nb", name: "NBWC November Zoom: Where Are You Going?", where: "Online · Zoom", note: "Picture where you want to be in a year and trade ideas and introductions · led by member and co-host Rianna Lettini", flyer: ["nov-zoom", "Flyer in lime green with the Greenpoint, Williamsburg and Bushwick stars"] },
  // Its flyer still names June's bar (TALEA) and an 8 pm end: the place here is the approved list's, and the end is left out.
  { start: "2026-11-13T18:00", area: "nb", name: "NBWC The Otherhood Happy Hour", where: "Rose’s R&R Bar · 457 Graham Ave, Williamsburg", note: "Ain’t no hood like the Otherhood · hosted by Kimberly Lewis & NBWC", flyer: ["otherhood", "Flyer with “The Otherhood” in red blackletter on cream"] },
  { start: "2026-11-13T12:30", end: "13:30", area: "wq", name: "WQWC November Zoom", where: "Online · Zoom", note: "Live monthly meeting for Western Queens members", flyer: ["wq-nov-zoom", "Flyer in white with a star for each Western Queens neighborhood"] },
  { start: "2026-11-10T11:00", end: "14:00", area: "nb", name: "NBWC: Coffee with the Collective, A Moment in the Frame", where: "West Street Coffee · 67 West St, Greenpoint", note: "Coffee, Balthazar pastries, networking and headshots for our new member directory", flyer: ["moment-frame", "Flyer with a hand in silver rings holding a lilac paper cup as coffee pours in"] },
  { start: "2026-11-08T16:30", end: "18:30", area: "nb", name: "NBWC Volleyball Reunion: Part 2 @ The Post BK", where: "The Post BK · 100 Dobbin St, Greenpoint", note: "Women in business, off duty · two hours of casual open-play volleyball, all levels welcome", flyer: ["volleyball-nov", "Flyer with “Volleyball, Open Play” in red over a player’s legs and a ball on a blue court"] },
  { start: "2026-11-06T09:00", end: "10:00", area: "wq", name: "WQWC Coffee Meetup Sunnyside", where: "Brookside Market · 43-15 Queens Blvd, Sunnyside", note: "Coffee, connections & Queens women in business", flyer: ["wq-sunnyside-coffee", "Flyer in pink with a coffee cup and a croissant drawn in dark red"] },
  { start: "2026-10-25T17:00", area: "nb", name: "NBWC Halloween Party", where: "Sweetwater · 105 N 6th St, Williamsburg", note: "Costumes, community, good vibes · invite only", flyer: ["halloween", "Flyer like a screen print: a woman’s face in red and black, green hair, NBWC across her eyes"] },
  { start: "2026-10-16T13:00", end: "14:00", area: "nb", name: "North Brooklyn Women Collective October Zoom", where: "Online · Zoom", note: "Introductions, referrals, real conversations and opportunities with local women · free for members" },
  { start: "2026-10-13T18:00", area: "nb", name: "The One at Soft Bar | NBWC Bookclub Episode #1", where: "Soft Bar + Cafe · 202 Banker St, Greenpoint", note: "Our first book club, on John Marrs’ The One", flyer: ["bookclub-theone", "Flyer like an old paperback: an eye in a keyhole, and a woman at a red doorway"] },
  { start: "2026-10-06T18:00", end: "20:00", area: "nb", name: "Pet People of North Brooklyn", where: "McCarren Parkhouse Cafe · 855 Lorimer St, Williamsburg", note: "A social for the humans who love them · with Letters to My Soul Dog, Makin’ Biscuits Cat Rescue and Poochs Parlor", flyer: ["pet-people", "Flyer with a cat in sunglasses and a terrier, both in wide straw hats, under a blue sky"] },
  // Its flyer says 5 to 7 pm and the approved list 7:30, so only the start both give is kept.
  { start: "2026-09-30T17:00", area: "nb", name: "NBWC Glam Six-Month Anniversary + Website Launch Party", where: "Milk & Roses · 35 Box St, Greenpoint", note: "Sparkly Party: the stars are aligning · six months of NBWC and the launch of our website & directory · members only", flyer: ["sparkly-party", "Flyer with “Sparkly Party” in yellow over a figure in silver behind falling glitter"] },
  { start: "2026-09-24T12:00", end: "13:30", area: "nb", name: "NBWC September Zoom: Mindful Connections", where: "Online · Zoom", note: "A grounding moment with member and co-host Joanna DeGroot Nichols (Lucent Healing), then intros, asks and referrals · free for members", flyer: ["sept-zoom", "Flyer in mint green with the Greenpoint, Williamsburg and Bushwick stars"] },
  { start: "2026-08-30T17:00", end: "20:00", area: "nb", name: "NBWC: Jade Anderson, The Power Within", where: "Flower Cat · 162 Noble St, Greenpoint", note: "Original live music, tarot, wine tasting and connection · a little magic, a little music, a lot of good energy", flyer: ["jade-anderson", "Flyer like a tarot card, “The Artist”: Jade Anderson beside a microphone, with gold stars and moons"] },
  { start: "2026-08-14T12:00", end: "13:00", area: "nb", name: "August Zoom: Let’s Practice!", where: "Online · Zoom", note: "A business communication lab: 120 seconds to share who you are, a story, what’s new and your ideal referral, then supportive feedback", flyer: ["aug-zoom", "Flyer in violet and blue with the Greenpoint, Williamsburg and Bushwick stars"] },
  { start: "2026-07-23T17:00", end: "19:00", area: "nb", name: "An Exclusive NBWC Wellness Evening: Move. Fuel. Connect.", where: "The Bar Method Williamsburg · 97 N 10th St, Suite 2B", note: "Barre, nutrition and connection with Erica Tachoir (The Bar Method) and Nicole Randazzo (Bettr Full)", flyer: ["wellness-evening", "Flyer with a barre class in black and white and portraits of Erica Tachoir and Nicole Randazzo"] },
  { start: "2026-07-08T12:00", end: "13:00", area: "nb", name: "North Brooklyn Women Collective: Monthly Connect #3", where: "Online · Zoom", note: "Introduce yourself, share what you’re building and meet collaborators", flyer: ["july-zoom", "Flyer in white and pale blue with the Greenpoint, Williamsburg and Bushwick stars"] },
  { start: "2026-06-29T17:00", area: "nb", name: "NBWC Volleyball in McCarren Park", where: "McCarren Park · Williamsburg", note: "Your inner high school volleyball star called. No skills required, no judgment allowed", flyer: ["volleyball-june", "Flyer with a vintage photo of four women leaping for a volleyball at the net"] },
  { start: "2026-06-28T18:00", area: "nb", name: "No Sunday Scaries with North Brooklyn Women Collective", where: "Designers Collab · 96 N 5th St, Williamsburg", note: "Arts, crafts, connection and an optional sauna & cold plunge at Othership · with Color Outside the Lines Collective", flyer: ["sunday-scaries", "Flyer with a paper collage of flowers, a sun, maps and an eye around the words"] },
  { start: "2026-06-22T18:30", end: "20:30", area: "nb", name: "North Brooklyn Women Collective Happy Hour @ TALEA", where: "TALEA Beer Co · 87 Richardson St, Williamsburg", note: "Beer with purpose · in partnership with TALEA Beer Co · hosted by Natasa & Kathleen Kyllo", flyer: ["happyhour-talea", "Flyer with “Beer with purpose” beside a hand holding a can of TALEA"] },
  { start: "2026-06-15T10:00", end: "11:00", area: "nb", name: "Coffee & Connection @ Greenpoint", where: "Variety Coffee Roasters · 190 Franklin St, Greenpoint", note: "NBWC × Tribe & Thrive · hosted by Natasa & Maria Isabel Correa", flyer: ["coffee-greenpoint", "Flyer with a woman on the waterfront grass behind an open “Coffee & Connection” poster"] },
  { start: "2026-05-29T12:00", end: "13:00", area: "nb", name: "North Brooklyn Women Collective is Logging In", where: "Online · Zoom", note: "Introduce yourself, pitch your business and meet more women from the neighborhood · camera on or off, all welcome", flyer: ["may-zoom", "Flyer in white and pale blue with the Greenpoint, Williamsburg and Bushwick stars"] },
  { start: "2026-05-17T16:00", end: "19:00", area: "nb", name: "North Brooklyn Women Collective is going Outside: Picnic Day", where: "McCarren Park · 776 Lorimer St, Williamsburg", note: "Our first picnic takeover · good company, honest conversations and creative energy", flyer: ["picnic-day", "Flyer with a picnic blanket, fruit, mugs and a book drawn in green, and a pink flower"] },
  { start: "2026-04-29T17:00", end: "19:00", area: "nb", name: "North Brooklyn Women Collective Happy Hour", where: "Milk & Roses · 35 Box St, Greenpoint", flyer: ["first-happyhour", "Flyer with a garden café: white iron chairs, green trellis and lamps at dusk"] },
];

/** One past event as the Past tab draws it: from the list above, or from Cal (`event`, whose own page it links to). */
export type PastEvent = {
  key: string; title: string; startTime: string; endTime: string | null; timeZone: string;
  constellation: string | null; where: string | null; note: string | null;
  flyer: { src: string; alt: string; whole: boolean } | null; event?: CalEvent;
};

export const KEPT_EVENTS: readonly PastEvent[] = KEPT.map(({ start, end, area, name, where, note, flyer }) => {
  const src = flyer && flyerSrc.get(flyer[0]);
  return {
    key: `${start}-${area}`, title: name, startTime: wallToIso(start, ZONE)!, endTime: end ? wallToIso(`${start.slice(0, 11)}${end}`, ZONE) : null, timeZone: ZONE,
    constellation: AREA[area], where, note: note ?? null, flyer: src ? { src, alt: flyer[1], whole: WHOLE.has(flyer[0]) } : null,
  };
});

const fold = (text: string) => text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
/** The words that tell one event from another: not the club's own name, which is in most titles. */
const COMMON = new Set("nbwc wqwc north brooklyn western queens women womens woman collective club the a an and at in is on of with for our".split(" "));
const words = (title: string) => new Set(fold(title).replace(/['’]/g, "").split(/[^a-z0-9]+/).filter((w) => w && !COMMON.has(w)));
const named = (title: string) => (/\bNBWC\b/i.test(title) ? AREA.nb : /\bWQWC\b/i.test(title) ? AREA.wq : null);

/**
 * Whether Cal's event is this kept one, entered there too: the same New York day, no other constellation named, and
 * either half of the shorter title's own words in common or, for one renamed since, the same start in the same constellation.
 */
export function sameEvent(kept: PastEvent, event: CalEvent): boolean {
  if (dayKey(kept.startTime, ZONE) !== dayKey(event.startTime, ZONE)) return false;
  const constellation = constellationName(event) ?? named(event.title);
  if (constellation && constellation !== kept.constellation) return false;
  const [a, b] = [words(kept.title), words(event.title)];
  const shared = [...a].filter((w) => b.has(w)).length;
  if (shared > 0 && shared * 2 >= Math.min(a.size, b.size)) return true;
  return !!constellation && Date.parse(kept.startTime) === Date.parse(event.startTime);
}

/** `business`: another business's calendar, whose past is its own: none of the club's kept events. */
export type PastFilters = { q?: string; category?: string; month?: string; business?: string };
/**
 * The page's filters on the kept events, which store no category: one belongs to a category its title names, read as the
 * calendar's kind colours read it (CANVAS_KINDS), so "Coffee Connection" finds "WQWC Coffee Meetup Sunnyside".
 */
function keptFor({ q, category, month }: PastFilters): PastEvent[] {
  const kinds = category ? CANVAS_KINDS.filter((re) => re.test(category)) : [];
  return KEPT_EVENTS.filter((e) =>
    (!month || dayKey(e.startTime, ZONE).startsWith(month))
    && (!category || kinds.some((re) => re.test(e.title)) || fold(e.title).includes(fold(category)))
    && (!q?.trim() || fold([e.title, e.where, e.note, e.constellation].filter(Boolean).join(" ")).includes(fold(q.trim()))));
}

const fromCal = (event: CalEvent, kept?: PastEvent): PastEvent => ({
  key: event.uid, title: event.title, startTime: event.startTime, endTime: event.endTime, timeZone: event.timeZone,
  constellation: constellationName(event) ?? named(event.title) ?? kept?.constellation ?? null, where: placeName(event),
  note: kept?.note ?? null, flyer: kept?.flyer ?? null, event,
});

/**
 * Cal's past events and the kept ones as one list, newest first, each event once: one that is in both is Cal's, with the
 * kept flyer and note. `events` is what Cal has answered so far of `total` (nothing while it is down). While more are
 * still to load, kept events as old as the last of them wait, so a later page never lands above what is on screen.
 */
export function pastEvents(events: readonly CalEvent[], total: number, filters: PastFilters = {}): { shown: PastEvent[]; total: number } {
  // Matched against every kept event, not only the ones the filters leave: Cal's copy may match a search that the kept one doesn't.
  const club = filters.business ? [] : KEPT_EVENTS;
  const taken = new Map<PastEvent, CalEvent>();
  for (const event of events) {
    const match = club.find((k) => !taken.has(k) && sameEvent(k, event));
    if (match) taken.set(match, event);
  }
  const copies = new Map([...taken].map(([k, event]) => [event.uid, k]));
  const own = (filters.business ? [] : keptFor(filters)).filter((k) => !taken.has(k));
  const last = events.length < total ? events.at(-1) : undefined;
  const ready = last ? own.filter((k) => dayKey(k.startTime, ZONE) > dayKey(last.startTime, ZONE)) : own;
  const shown = [...events.map((e) => fromCal(e, copies.get(e.uid))), ...ready]
    .sort((a, b) => Date.parse(b.startTime) - Date.parse(a.startTime));
  return { shown, total: total + own.length };
}
