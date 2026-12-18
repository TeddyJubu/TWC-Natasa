import { queryOptions } from "@tanstack/react-query";
import { pinlessOn } from "@/app/site-preview";
import { rosterFn } from "./fns";
import type { Roster } from "./roster.server";

export type { Roster, RosterMember } from "./roster.server";

const NOBODY: Roster = { members: [], leads: {} };

/** The club's real members for the canvas's charts, cards and strips: for members and admins, and anyone past the PIN while it is on (roster.server.ts). */
/** On the open home without the PIN (pinlessOn): nobody, without asking (the function is behind the PIN). */
export const rosterQuery = queryOptions({ queryKey: ["roster"], queryFn: (): Promise<Roster> => (pinlessOn() ? Promise.resolve(NOBODY) : rosterFn()), staleTime: 60_000 });
