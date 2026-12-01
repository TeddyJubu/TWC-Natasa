import { queryOptions } from "@tanstack/react-query";
import { rosterFn } from "./fns";

export type { Roster, RosterMember } from "./roster.server";

/** The club's real members for the canvas's charts, cards and strips; a visitor gets no member, only who leads the club while behind the PIN. */
export const rosterQuery = queryOptions({ queryKey: ["roster"], queryFn: () => rosterFn(), staleTime: Infinity });
