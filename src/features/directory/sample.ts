// The few members the signed-in directory opens on.
/** How many the directory opens on, before she searches or filters (owner's request, 2026-12-24). */
export const SAMPLE = 6;

/** The keys of up to six of them, at random, none twice. */
export function drawSample(people: readonly { key: string }[]): string[] {
  const left = people.map((p) => p.key);
  const out: string[] = [];
  while (out.length < SAMPLE && left.length) out.push(...left.splice(Math.floor(Math.random() * left.length), 1));
  return out;
}
