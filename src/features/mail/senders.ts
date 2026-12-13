// The name each club address sends under, the one place it is kept (TWCN-25): admin Mail's replies, new messages and
// forwards go out From one of the club's addresses (CLUB_ADDRESSES, else EMAIL_FROM) with this display name. Pure, so
// the server's send and the Mail screen's words share it.

export const CLUB_NAME = "The Women's Collective";

/** The constellation addresses by their part before the @, and the constellation each speaks for. */
const CONSTELLATIONS: Record<string, string> = {
  northbrooklyn: "North Brooklyn",
  queens: "Western Queens",
  brownstone: "Brownstone Brooklyn",
  uptown: "Uptown Manhattan",
  downtown: "Downtown Manhattan",
};

const localPart = (address: string) => address.trim().toLowerCase().split("@")[0] ?? "";

/** "The Women's Collective — North Brooklyn" for a constellation's address; the club's own name for info@, support@,
 *  hello@ and any other. */
export function senderName(address: string): string {
  const place = Object.hasOwn(CONSTELLATIONS, localPart(address)) ? CONSTELLATIONS[localPart(address)] : undefined;
  return place ? `${CLUB_NAME} — ${place}` : CLUB_NAME;
}

/** An address as a short choice reads it: "northbrooklyn@" when every address in the list shares its domain. */
export function shortAddress(address: string, list: readonly string[]): string {
  const domain = (a: string) => a.slice(a.indexOf("@") + 1);
  return list.every((a) => domain(a) === domain(address)) ? `${localPart(address)}@` : address;
}
