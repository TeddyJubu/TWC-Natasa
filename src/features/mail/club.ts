// The one rule for what counts as club mail (design TWCN-17 §3), applied by the server at every door: a message with a
// club address in its From, To or Cc, or in a header the forwarding sets. Pure, so tests and the sync share it.

/** The headers the rule reads, lower case. */
export const CLUB_HEADERS = ["from", "to", "cc", "delivered-to", "x-forwarded-to", "x-original-to"] as const;

const LOCAL = "[a-z0-9.!#$%&'*+/=?^_`{|}~-]+";
const DOMAIN = "[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.[a-z]{2,}";
const ADDRESS = new RegExp(`^${LOCAL}@${DOMAIN}$`);
/** In order: a quoted display name (skipped), an address in angle brackets, or a bare address. */
const TOKEN = new RegExp(`"(?:[^"\\\\]|\\\\.)*"|<([^<>]*)>|(${LOCAL}@${DOMAIN})`, "g");

/** Every address in a header line (`"O'Brien, Maya" <maya@x.test>, o'brien@y.test`), lower case, in order. */
export function addressesIn(line: string): string[] {
  const found: string[] = [];
  for (const [, angled, bare] of line.toLowerCase().matchAll(TOKEN)) {
    const address = (angled ?? bare ?? "").trim();
    if (ADDRESS.test(address)) found.push(address);
  }
  return found;
}

/** The first address in a line, lower case, or "". */
export const firstAddress = (line: string): string => addressesIn(line)[0] ?? "";

/** Headers by lower-case name, repeated ones joined by ", " (a message can carry several Delivered-To). */
export function headerMap(headers: readonly { name: string; value: string }[] | undefined): Map<string, string> {
  const map = new Map<string, string>();
  for (const { name, value } of headers ?? []) {
    const key = name.toLowerCase();
    map.set(key, map.has(key) ? `${map.get(key)}, ${value}` : value);
  }
  return map;
}

export function isClubMail(headers: Map<string, string>, club: readonly string[]): boolean {
  const set = new Set(club);
  return CLUB_HEADERS.some((name) => addressesIn(headers.get(name) ?? "").some((a) => set.has(a)));
}

/** Where the club address a message came to is read, in order: what it was sent to, then what the forwarding set. */
const ADDRESSED = ["to", "cc", "delivered-to", "x-forwarded-to", "x-original-to"] as const;

/**
 * The club address a message came to: the first one in To, Cc, Delivered-To, X-Forwarded-To, X-Original-To; for mail
 * the club sent (`sent`), the one in its From first. Only ever an entry of `club`; null when it names none.
 */
export function clubAddressOf(headers: Map<string, string>, club: readonly string[], sent = false): string | null {
  for (const name of sent ? ["from", ...ADDRESSED] : ADDRESSED) {
    const found = addressesIn(headers.get(name) ?? "").find((a) => club.includes(a));
    if (found) return found;
  }
  return null;
}

/** Whether a cached message is one address's mail: that address in its From, To or Cc. */
export const namesAddress = (row: { from_addr: string; to_addr: string; cc_addr: string }, address: string) =>
  [row.from_addr, row.to_addr, row.cc_addr].some((line) => addressesIn(line).includes(address));

/** Gmail's search for club mail, built by the server only: any club address in To, Cc, From or Delivered-To. */
export const clubQuery = (club: readonly string[]) =>
  `{${club.flatMap((a) => [`to:${a}`, `cc:${a}`, `from:${a}`, `deliveredto:${a}`]).join(" ")}}`;

/** An admin's search as quoted words only: no operator, brace or parenthesis of hers reaches Gmail's query. */
export function searchWords(q: string): string {
  return q.split(/\s+/).map((w) => w.replace(/["{}()\\]/g, "").trim()).filter(Boolean).slice(0, 12).map((w) => `"${w}"`).join(" ");
}
