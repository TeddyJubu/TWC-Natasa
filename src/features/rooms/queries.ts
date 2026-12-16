import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { canRetry } from "@/app/refusal";
import type { ConId } from "@/features/directory/constellations";
import { channelOf, POLL_MS, type ChannelId } from "./channels";
import { roomFn, roomsFn, type RoomRef } from "./fns";
import type { Room, Rooms } from "./rooms.server";

export type { Room, RoomChannel, RoomMessage, RoomPerson, Rooms } from "./rooms.server";

/** A constellation's channels and her own switches; null asks for her own constellation. The server decides which she may open. */
export const roomsQuery = (con: ConId | null) => queryOptions({ queryKey: ["rooms", con], queryFn: () => roomsFn({ data: { con } }) });

export const roomKey = ({ con, channel }: RoomRef) => ["room", con, channel] as const;

/** The room whose chat RoomsPanel shows for `channel`, or null when it shows the Join step (a private room she isn't in). */
export function chatPlace(rooms: Rooms, channel: ChannelId): RoomRef | null {
  if (!rooms.con) return null;
  return channelOf(channel).private && !rooms.channels.find((c) => c.id === channel)?.joined ? null : { con: rooms.con.id, channel };
}

/** The newest messages laid under the older ones she has loaded and that are still there (`older`); on their own when there is a gap between the two. */
export function mergeRoom(had: Room | undefined, { older: kept, ...next }: Room): Room {
  const first = next.messages[0]?.id;
  if (!had || !next.earlier || first === undefined || !had.messages.some((m) => m.id >= first)) return next;
  const older = had.messages.filter((m) => m.id < first && (!kept || kept.includes(m.id)));
  return older.length ? { ...next, messages: [...older, ...next.messages], earlier: had.earlier } : next;
}

/**
 * One room, asked again every POLL_MS while its page is open in a visible tab. The ask carries what she already has
 * (`seen`), and the server answers `same` while nothing changed. A refusal (she left it elsewhere) stops the asking.
 */
export const roomQuery = (ref: RoomRef) => queryOptions({
  queryKey: roomKey(ref),
  queryFn: async ({ client, queryKey }: { client: QueryClient; queryKey: ReturnType<typeof roomKey> }): Promise<Room> => {
    const had = client.getQueryData<Room>(queryKey);
    const next = await roomFn({ data: { ...ref, seen: had?.seen ?? null, from: had?.messages[0]?.id ?? null } });
    const now = client.getQueryData<Room>(queryKey) ?? had;
    return "same" in next ? now! : mergeRoom(now, next);
  },
  staleTime: 0,
  refetchInterval: (q) => (q.state.error && !canRetry(q.state.error) ? false : POLL_MS),
});
