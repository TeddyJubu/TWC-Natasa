import type { RosterMember } from "@/features/roster/queries";

/** How long one draw of the home page's members lasts. */
export const DRAW_MS = 4 * 60 * 60 * 1000;
/** The draw of this moment: one number for everyone, up by one every four hours. */
export const currentDraw = () => Math.floor(Date.now() / DRAW_MS);

/** A member's place in a draw: her photo's address and the draw, hashed (FNV-1a, then murmur's finish), so it looks
 *  random yet is the same for everyone, and a member who joins or leaves moves nobody else. */
function place(m: RosterMember, draw: number): number {
  let h = 2166136261;
  for (const ch of `${draw}:${m.photo}`) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Up to eight members at random, others with each draw, taking turns between the constellations so both areas show; the
 *  founder leads North Brooklyn and is named there, so the row is the members. */
export function stripMembers(members: RosterMember[], draw: number, n = 8): RosterMember[] {
  const groups = new Map<string, RosterMember[]>();
  for (const m of members) if (!m.founder) groups.set(m.constellation, [...(groups.get(m.constellation) ?? []), m]);
  const lists = [...groups.values()].map((l) => l.map((m) => ({ m, at: place(m, draw) })).sort((a, b) => a.at - b.at).map((x) => x.m));
  const out: RosterMember[] = [];
  for (let i = 0; out.length < n && lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length && out.length < n) out.push(l[i]);
  return out;
}

/** One band's members in this draw's order: all of them, shuffled the same way for everyone and again every four hours. */
export const drawnMembers = (members: RosterMember[], draw: number): RosterMember[] =>
  members.map((m) => ({ m, at: place(m, draw) })).sort((a, b) => a.at - b.at).map((x) => x.m);
