// The directory's industry pills: the canvas's nine, in its order, less those no listed member has. A member's industry is
// the roster's (`rosterFacts`), the one the constellation bands' cards show; nothing here guesses one. One the canvas
// doesn't name comes after them, as the roster words it.
const CANVAS = [
  "Health & wellness", "Beauty & fashion", "Coaching & consulting", "Creative & media", "Real estate & home",
  "Finance & legal", "Food & hospitality", "Makers & retail", "Education & family",
];

export function industriesOf(people: readonly { industry?: string }[]): string[] {
  const had = new Set(people.flatMap((p) => p.industry ?? []));
  return [...CANVAS.filter((i) => had.delete(i)), ...[...had].sort((a, b) => a.localeCompare(b))];
}
