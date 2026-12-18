// The chat Rooms' fixed catalogue and limits, shared by the server (rooms.server.ts, which checks them) and the page.
// A room is one of these channels in one constellation. No import but a type: the page's route reads this in every-page
// code, and the constellations' own module carries the map.
import type { ConId } from "@/features/directory/constellations";

export type Channel = { id: string; name: string; private?: true };
/** In the prototype's order. A `private` one shows only its name until she joins it herself. */
export const CHANNELS = [
  { id: "general", name: "General chat" },
  { id: "buysell", name: "Buy, sell & swap" },
  { id: "recs", name: "Recommendations" },
  { id: "business", name: "Business & side hustles" },
  { id: "jobs", name: "Jobs & collaborations" },
  { id: "finance", name: "Finance & wealth" },
  { id: "wellness", name: "Wellness & run club" },
  { id: "otherhood", name: "The Otherhood" },
  { id: "moms", name: "Moms", private: true },
  { id: "queer", name: "Lesbian & queer women", private: true },
  { id: "food", name: "Food & going out" },
] as const satisfies readonly Channel[];
export type ChannelId = (typeof CHANNELS)[number]["id"];
export const CHANNEL_IDS: readonly ChannelId[] = CHANNELS.map((c) => c.id);
export const channelOf = (id: ChannelId): Channel => CHANNELS.find((c) => c.id === id)!;
export const isPrivate = (id: ChannelId): boolean => channelOf(id).private === true;
/** The channels a link may name. A Private one never goes in an address, which browsers and servers keep. */
export const isOpenChannel = (v: unknown): v is ChannelId => CHANNELS.some((c) => c.id === v && !("private" in c));
export const OPEN_CHANNELS = CHANNELS.filter((c) => !isPrivate(c.id));

/** The five constellations, by id (constellations.ts has their names; rooms.test.ts holds the two together). */
export const CON_IDS = ["nb", "wq", "sb", "uptown", "downtown"] as const satisfies readonly ConId[];
export const isCon = (v: unknown): v is ConId => (CON_IDS as readonly unknown[]).includes(v);

export const MAX_MESSAGE = 1000;
/** Messages a page: the newest ones, then as many again for each "Earlier messages". */
export const MESSAGES = 50;
/** Messages further up than this many are let go from an open page. */
export const MAX_LOADED = 2_000;
/** How often an open page in a visible tab asks for news, and says she is here. */
export const POLL_MS = 6_000;
export const HEARTBEAT_MS = 45_000;
/** She counts as online this long after her page's last heartbeat. */
export const ONLINE_MS = 120_000;
/** Who wrote in the room in the last so many days has a dot there, listed in the directory or not. */
export const RECENT_DAYS = 30;
/** Dots drawn in one room, hers first and then who is online; the rest are a number. What the field holds at 240px tall. */
export const MAX_DOTS = 46;
/** As many of them as a phone's field holds (twc-app.css hides the ones after). */
export const PHONE_DOTS = 14;
