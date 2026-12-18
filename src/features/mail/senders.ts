// The name each club address sends under, the one place it is kept (TWCN-25): admin Mail's replies, new messages and
// forwards go out From one of the club's addresses (CLUB_ADDRESSES, else EMAIL_FROM) with this display name. Pure, so
// the server's send and the Mail screen's words share it. Each constellation address also has its constellation's
// colour (TWCN-27): the three-star mark in that colour heads its mail and sits beside the address on the Mail screen.

export const CLUB_NAME = "The Women's Collective";

/** The constellation keys the site's `[data-con]` colours use (twc-lexicon.css: nb, wq, sb, uptown, downtown). */
export type Constellation = "nb" | "wq" | "sb" | "uptown" | "downtown";

/** A constellation address's place, its `[data-con]` key and its colour: the site's own constellation colour (the
 *  `--color-sb-*` token in styles.css that `[data-con]` gives `--con`), as hex for the mail, which has no stylesheet. */
export type ConstellationSender = { place: string; con: Constellation; colour: string };

/** Each constellation's colour, the `--con` token in twc-lexicon.css, as hex for email (which has no stylesheet). */
export const CONSTELLATION_COLOURS: Record<Constellation, string> = {
  nb: "#63d873", wq: "#a685e2", sb: "#4fa6de", uptown: "#f8de6e", downtown: "#ec4a43",
};

/** The constellation addresses by their part before the @. */
const CONSTELLATIONS: Record<string, ConstellationSender> = {
  northbrooklyn: { place: "North Brooklyn", con: "nb", colour: CONSTELLATION_COLOURS.nb },
  queens: { place: "Western Queens", con: "wq", colour: CONSTELLATION_COLOURS.wq },
  brownstone: { place: "Brownstone Brooklyn", con: "sb", colour: CONSTELLATION_COLOURS.sb },
  uptown: { place: "Uptown Manhattan", con: "uptown", colour: CONSTELLATION_COLOURS.uptown },
  downtown: { place: "Downtown Manhattan", con: "downtown", colour: CONSTELLATION_COLOURS.downtown },
};

const localPart = (address: string) => address.trim().toLowerCase().split("@")[0] ?? "";

/** The constellation an address speaks for; none for info@, support@, hello@ and any other, which wear the club's mark. */
export function senderConstellation(address: string | undefined): ConstellationSender | undefined {
  const local = address ? localPart(address) : "";
  return Object.hasOwn(CONSTELLATIONS, local) ? CONSTELLATIONS[local] : undefined;
}

/** Every constellation address's part before the @, with its constellation, in the site's order. */
export const CONSTELLATION_SENDERS: readonly (readonly [string, ConstellationSender])[] = Object.entries(CONSTELLATIONS);

/** "The Women's Collective — North Brooklyn" for a constellation's address; the club's own name for info@, support@,
 *  hello@ and any other. */
export function senderName(address: string): string {
  const place = senderConstellation(address)?.place;
  return place ? `${CLUB_NAME} — ${place}` : CLUB_NAME;
}

/** An address as a short choice reads it: "northbrooklyn@" when every address in the list shares its domain. */
export function shortAddress(address: string, list: readonly string[]): string {
  const domain = (a: string) => a.slice(a.indexOf("@") + 1);
  return list.every((a) => domain(a) === domain(address)) ? `${localPart(address)}@` : address;
}
