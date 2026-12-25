// Chat rooms server functions. Each handler lazy-imports rooms.server.ts (kept out of the client bundle) and runs it
// through serve(); the domain code checks who she is and which room she may open. All are POST, the reads too: a GET's
// input is part of its address, which proxies log, and a Private channel's name next to a member is nobody's to log.
import { createServerFn } from "@tanstack/react-start";
import type { ConId } from "@/features/directory/constellations";
import type { ChannelId } from "./channels";

const pass = <T,>(input: unknown) => input as T;
export type RoomRef = { con: ConId; channel: ChannelId };

export const roomsFn = createServerFn({ method: "POST" })
  .validator(pass<{ con: ConId | null }>)
  .handler(async ({ data }) => {
    const [{ serve }, r] = await Promise.all([import("@/server/context.server"), import("./rooms.server")]);
    return serve((c) => r.rooms(c, data));
  });

export const roomFn = createServerFn({ method: "POST" })
  .validator(pass<RoomRef & { seen: string | null; from: number | null }>)
  .handler(async ({ data }) => {
    const [{ serve }, r] = await Promise.all([import("@/server/context.server"), import("./rooms.server")]);
    return serve((c) => r.room(c, data));
  });

export const earlierMessagesFn = createServerFn({ method: "POST" })
  .validator(pass<RoomRef & { before: number }>)
  .handler(async ({ data }) => {
    const [{ serve }, r] = await Promise.all([import("@/server/context.server"), import("./rooms.server")]);
    return serve((c) => r.earlierMessages(c, data));
  });

export const sendMessageFn = createServerFn({ method: "POST" })
  .validator(pass<RoomRef & { body: string; attempt?: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, r] = await Promise.all([import("@/server/context.server"), import("./rooms.server")]);
    return serve((c) => r.sendMessage(c, data));
  });

export const deleteMessageFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: number }>)
  .handler(async ({ data }) => {
    const [{ serve }, r] = await Promise.all([import("@/server/context.server"), import("./rooms.server")]);
    return serve((c) => r.deleteMessage(c, data));
  });

export const joinRoomFn = createServerFn({ method: "POST" })
  .validator(pass<RoomRef>)
  .handler(async ({ data }) => {
    const [{ serve }, r] = await Promise.all([import("@/server/context.server"), import("./rooms.server")]);
    return serve((c) => r.joinRoom(c, data));
  });

export const leaveRoomFn = createServerFn({ method: "POST" })
  .validator(pass<RoomRef>)
  .handler(async ({ data }) => {
    const [{ serve }, r] = await Promise.all([import("@/server/context.server"), import("./rooms.server")]);
    return serve((c) => r.leaveRoom(c, data));
  });

export const setOnlineFn = createServerFn({ method: "POST" })
  .validator(pass<{ con: ConId; on: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, r] = await Promise.all([import("@/server/context.server"), import("./rooms.server")]);
    return serve((c) => r.setOnline(c, data));
  });

export const heartbeatFn = createServerFn({ method: "POST" })
  .validator(pass<{ con: ConId }>)
  .handler(async ({ data }) => {
    const [{ serve }, r] = await Promise.all([import("@/server/context.server"), import("./rooms.server")]);
    return serve((c) => r.heartbeat(c, data));
  });
