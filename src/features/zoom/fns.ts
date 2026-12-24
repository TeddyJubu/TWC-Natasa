// The Zoom calendar's server functions; each handler lazy-imports zoom.server.ts and runs it through serve(), whose
// domain code checks who asks.
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;
const server = () => Promise.all([import("@/server/context.server"), import("./zoom.server")]);

export const zoomCalendarFn = createServerFn().handler(async () => {
  const [{ serve }, z] = await server();
  return serve((c) => z.zoomCalendar(c));
});

export const myZoomsFn = createServerFn().handler(async () => {
  const [{ serve }, z] = await server();
  return serve((c) => z.myZooms(c));
});

export type ZoomAsk = { month: string; topic: string; date: string; time: string; note: string };
export const askToHostFn = createServerFn({ method: "POST" })
  .validator(pass<ZoomAsk>)
  .handler(async ({ data }) => {
    const [{ serve }, z] = await server();
    return serve((c) => z.askToHost(c, data));
  });

export const withdrawZoomFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, z] = await server();
    return serve((c) => z.withdrawZoom(c, data));
  });

export const adminZoomHostsFn = createServerFn().handler(async () => {
  const [{ serve }, z] = await server();
  return serve((c) => z.adminZoomHosts(c));
});

/** `was`: the status the admin was looking at, so an answer to a page left behind is refused. */
export type ZoomDecision = { id: string; was: "requested" | "confirmed" | "declined"; status: "confirmed" | "declined"; date?: string; time?: string; wasDate?: string; wasTime?: string };
export const decideZoomHostFn = createServerFn({ method: "POST" })
  .validator(pass<ZoomDecision>)
  .handler(async ({ data }) => {
    const [{ serve }, z] = await server();
    return serve((c) => z.decideZoomHost(c, data));
  });
