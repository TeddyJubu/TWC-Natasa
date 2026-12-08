// The one rule for what counts as club mail (design TWCN-17 §3), applied by the server at every door: a message with a
// club address in its From, To or Cc, or in a header the forwarding sets. Pure, so tests and the sync share it.

/** The headers the rule reads, lower case. */
export const CLUB_HEADERS = ["from", "to", "cc", "delivered-to", "x-forwarded-to", "x-original-to"] as const;

const ADDRESS = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/g;

/** Every address in a header line (`Maya <maya@x.test>, rosa@y.test`), lower case. */
export const addressesIn = (line: string): string[] => line.toLowerCase().match(ADDRESS) ?? [];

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

/** Gmail's search for club mail, built by the server only: any club address in To, Cc, From or Delivered-To. */
export const clubQuery = (club: readonly string[]) =>
  `{${club.flatMap((a) => [`to:${a}`, `cc:${a}`, `from:${a}`, `deliveredto:${a}`]).join(" ")}}`;

/** An admin's search as quoted words only: no operator, brace or parenthesis of hers reaches Gmail's query. */
export function searchWords(q: string): string {
  return q.split(/\s+/).map((w) => w.replace(/["{}()\\]/g, "").trim()).filter(Boolean).slice(0, 12).map((w) => `"${w}"`).join(" ");
}
