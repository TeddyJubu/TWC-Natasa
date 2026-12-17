// A sentence the list and the builder both ask with.
/** What deleting an automation does to the members part-way through it; nothing when there are none. */
export const stopsFor = (active: number) =>
  active === 0 ? "" : ` ${active === 1 ? "The 1 member" : `The ${active} members`} part-way through ${active === 1 ? "stops" : "stop"}, and emails not yet sent won’t go.`;
