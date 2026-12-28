import * as React from "react";
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { sendOnce } from "@/app/api";
import type { ConId } from "@/features/directory/constellations";
import { HEARTBEAT_MS } from "./channels";
import { deleteMessageFn, earlierMessagesFn, heartbeatFn, joinRoomFn, leaveRoomFn, sendMessageFn, setOnlineFn, type RoomRef } from "./fns";
import { mergeRoom, roomKey, type Room, type Rooms } from "./queries";

const patchRooms = (qc: QueryClient, patch: (rooms: Rooms) => Rooms) => qc.setQueriesData<Rooms>({ queryKey: ["rooms"] }, (data) => data && patch(data));
/** Changes one room in the cache, dropping an ask already on its way, whose answer is older. */
async function patchRoom(qc: QueryClient, ref: RoomRef, patch: (room: Room | undefined) => Room | undefined) {
  await qc.cancelQueries({ queryKey: roomKey(ref) });
  qc.setQueryData<Room>(roomKey(ref), patch);
}

export function useSendMessage(ref: RoomRef) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => sendOnce(`room:${ref.con}:${ref.channel}`, (attempt) => sendMessageFn({ data: { ...ref, body, attempt } })),
    onSuccess: (room) => patchRoom(qc, ref, (had) => mergeRoom(had, room)),
  });
}

/** Lays the page of messages before the ones she has over them. */
export function useEarlierMessages(ref: RoomRef) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (before: number) => earlierMessagesFn({ data: { ...ref, before } }),
    onSuccess: (page, before) => patchRoom(qc, ref, (had) => had && { ...had, messages: [...page.messages, ...had.messages.filter((m) => m.id >= before)], earlier: page.earlier }),
  });
}

export function useDeleteMessage(ref: RoomRef) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => deleteMessageFn({ data: { id } }),
    onSuccess: (_, id) => patchRoom(qc, ref, (had) => had && { ...had, messages: had.messages.filter((m) => m.id !== id) }),
  });
}

const setJoined = (qc: QueryClient, { con, channel }: RoomRef, joined: boolean) =>
  patchRooms(qc, (r) => (r.con?.id === con ? { ...r, channels: r.channels.map((c) => (c.id === channel ? { ...c, joined } : c)) } : r));

export function useJoinRoom(ref: RoomRef) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => joinRoomFn({ data: ref }), onSuccess: () => setJoined(qc, ref, true) });
}

/** Out of the room, and out of this browser too: nothing she read in it stays in the cache. */
export function useLeaveRoom(ref: RoomRef) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => leaveRoomFn({ data: ref }),
    onSuccess: async () => {
      await qc.cancelQueries({ queryKey: roomKey(ref) });
      setJoined(qc, ref, false);
      qc.removeQueries({ queryKey: roomKey(ref) });
    },
  });
}

/** "Show me as online", for every room at once; the open room's dots are asked for again. */
export function useSetOnline(con: ConId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (on: boolean) => setOnlineFn({ data: { con, on } }),
    onSuccess: ({ online }) => {
      patchRooms(qc, (r) => ({ ...r, online }));
      void qc.invalidateQueries({ queryKey: ["room"] }); // not waited on: the switch has its answer
    },
  });
}

/** While her switch is on and this page is in a visible tab, says so every HEARTBEAT_MS; off in another tab, the switch here follows. */
export function useHeartbeat(con: ConId | undefined, on: boolean) {
  const qc = useQueryClient();
  const { mutate } = useMutation({
    mutationFn: (con: ConId) => heartbeatFn({ data: { con } }),
    onSuccess: ({ online }) => { if (!online) patchRooms(qc, (r) => ({ ...r, online })); },
  });
  React.useEffect(() => {
    if (!con || !on) return;
    const beat = () => { if (!document.hidden) mutate(con); };
    beat();
    const timer = setInterval(beat, HEARTBEAT_MS);
    document.addEventListener("visibilitychange", beat);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", beat); };
  }, [con, on, mutate]);
}
