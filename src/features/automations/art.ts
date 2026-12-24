// Client-safe: the pictures an automation email can carry under its headline, by key and name (the builder's choice).
// The files and their alt texts are `ARTS` in src/server/email-hoods.ts, which must hold every key here.
export const ART_LABELS = {
  "your-photo": "Two round frames",
  "three-things": "Three stars and You",
  "already-here": "You among the stars",
  "on-the-map": "Not on the map yet",
  "come-along": "Sun and moon",
  "a-little-more": "A star with dotted lines",
  "you-and-her": "Two stars joined",
  "map-three": "Map No. III",
} as const;
export type ArtKey = keyof typeof ART_LABELS;
export const ART_KEYS = Object.keys(ART_LABELS) as ArtKey[];
export const isArtKey = (v: unknown): v is ArtKey => typeof v === "string" && Object.hasOwn(ART_LABELS, v);
